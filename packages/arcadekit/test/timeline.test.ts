import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Seat } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Vec2 } from "arcadekit/math"
import { Story } from "arcadekit/testing"
import { Timeline, Tween } from "arcadekit/timeline"
import { does, everywhere, quiet, through, ticks } from "./everywhere.ts"

const Pad = Input.actions("Pad", {
  A: Input.button(), B: Input.button(), C: Input.button(),
  D: Input.button(), E: Input.button(), F: Input.button()
})
const PadKeys = Input.bind(Pad, {
  A: [Input.key("KeyA")],
  B: [Input.key("KeyB")],
  C: [Input.key("KeyC")],
  D: [Input.key("KeyD")],
  E: [Input.key("KeyE")],
  F: [Input.key("KeyF")]
})
class Ringer extends Node.Contract<Ringer, { readonly rung: Effect.Effect<number>; readonly ring: Effect.Effect<void> }>()("Ringer") {}
const { call, during, parallel, repeat, sequence, to, wait } = Timeline

/** A node that plays one timeline, says what happened and hears every button. */
const player = <const K extends string>(
  options: (say: (what: string) => Effect.Effect<void>) => Timeline.Options<K, never>
) => {
  class Player extends Node.Service<Player>()("Player", {
    make: Effect.gen(function*() {
      const log = yield* Node.state<readonly string[]>([])
      const say = (what: string) => log.update(all => [...all, what])
      const film = yield* Timeline.make(options(say))
      yield* Node.connect(film.finished, () => say("finished"))
      yield* Node.connect(Input.pressed(Pad.A), () => film.play)
      yield* Node.connect(Input.pressed(Pad.B), () => film.pause)
      yield* Node.connect(Input.pressed(Pad.C), () => film.resume)
      yield* Node.connect(Input.pressed(Pad.D), () => film.skip)
      yield* Node.connect(Input.pressed(Pad.E), () => film.seek(ticks(5)))
      yield* Node.connect(Input.pressed(Pad.F), () => film.seek("1 hour"))
      return { log: log.get, playing: film.playing, at: film.at, left: film.left, values: Effect.all(film.values as Readonly<Record<string, Effect.Effect<number>>>) }
    })
  }) {}
  const Game = Node.simulation(Player, { input: [Pad], players: 1 })
  // One that comes later is made again when the game goes back.
  class Late extends Node.Service<Late>()("Late", {
    make: Effect.gen(function*() {
      const players = yield* Node.group("Players", Player)
      yield* Node.after(ticks(2), players.spawn())
    })
  }) {}
  const LateGame = Node.simulation(Late, { input: [Pad], players: 1 })
  return {
    see: (...script: Parameters<typeof everywhere>[1]) => {
      everywhere(Game, script)
      everywhere(LateGame, [...quiet(2), ...script])
      return through(Game, Player, script, it => Effect.all(it)).map(({ at, left, ...rest }) =>
        ({ ...rest, at: Math.round(at * 60), left: Math.round(left * 60) }))
    },
    open: () => through(Game, Player, [], () => Effect.void)
  }
}

describe("a timeline", () => {
  const gate = player(say => ({
    from: { x: 0, y: 2 },
    play: sequence(
      call(say("start")),
      parallel(
        sequence(to("x", 10, ticks(5)), call(say("half")), wait(ticks(2)), to("x", 20, ticks(5))),
        sequence(wait(ticks(5)), call(say("sound")), to("y", 0, ticks(2)))
      ),
      call(say("open"), { onSkip: true })
    )
  }))

  it("joins branches at the longest one, and runs calls in order", () => {
    const seen = gate.see(does(Pad.A), ...quiet(13))
    expect(seen.map(it => (it.values as { x: number }).x)).toEqual([0, 2, 4, 6, 8, 10, 10, 10, 12, 14, 16, 18, 20, 20])
    expect(seen.map(it => (it.values as { y: number }).y)).toEqual([2, 2, 2, 2, 2, 2, 1, 0, 0, 0, 0, 0, 0, 0])
    expect(seen.map(it => it.at)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12])
    expect(seen.map(it => it.left)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 0])
    expect(seen.map(it => it.playing)).toEqual([...Array(12).fill(true), false, false])
    expect(seen.map(it => it.log.length)).toEqual([1, 1, 1, 1, 1, 3, 3, 3, 3, 3, 3, 3, 5, 5])
    expect(seen.at(-1)!.log).toEqual(["start", "half", "sound", "open", "finished"])
  })

  it("waits for play, and plays again from the start", () => {
    const seen = gate.see(...quiet(2), does(Pad.A), ...quiet(3), does(Pad.A), ...quiet(12), does(Pad.A), ...quiet(1))
    expect(seen.map(it => it.at)).toEqual([0, 0, 0, 1, 2, 3, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 0, 1])
    expect(seen[1]).toMatchObject({ playing: false, log: [] })
    expect(seen.at(-1)!.log).toEqual(["start", "start", "half", "sound", "open", "finished", "start"])
  })

  it("stands still while it is paused, and runs each call once", () => {
    const seen = gate.see(does(Pad.A), ...quiet(4), does(Pad.B), ...quiet(2), does(Pad.C), ...quiet(3))
    expect(seen.map(it => it.at)).toEqual([0, 1, 2, 3, 4, 4, 4, 4, 4, 5, 6, 7])
    expect(seen.at(-1)!.log).toEqual(["start", "half", "sound"])
    // It cannot go on from its end, only play again.
    expect(gate.see(does(Pad.A), ...quiet(12), does(Pad.C), ...quiet(2)).at(-1)).toMatchObject({ at: 12, playing: false })
  })

  it("runs nothing it was sought past, and only what is marked when it is skipped", () => {
    const sought = gate.see(does(Pad.A), does(), does(Pad.E), ...quiet(8))
    expect(sought.map(it => it.at)).toEqual([0, 1, 5, 6, 7, 8, 9, 10, 11, 12, 12])
    expect(sought.at(-1)!.log).toEqual(["start", "open", "finished"])
    expect(gate.see(does(Pad.E), ...quiet(2)).at(-1)).toMatchObject({ at: 5, playing: false, log: [] })
    expect(gate.see(does(Pad.A), does(Pad.F), ...quiet(2)).at(-1)).toMatchObject({ at: 12, playing: false, log: ["start", "finished"] })
    const skipped = gate.see(does(Pad.A), ...quiet(2), does(Pad.D), does(Pad.D), ...quiet(2))
    expect(skipped[3]).toMatchObject({ at: 12, playing: false, values: { x: 20, y: 0 }, log: ["start", "open", "finished"] })
    expect(skipped.at(-1)!.log).toHaveLength(3)
  })

  it("starts by itself, repeats parts and runs an effect all through a stretch", () => {
    const drum = player(say => ({
      autoplay: true,
      play: sequence(repeat(2, sequence(call(say("hit")), wait(ticks(2)))), during(ticks(4), part => say(String(part))))
    }))
    const seen = drum.see(...quiet(9))
    expect(seen.map(it => it.at)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 8])
    expect(seen.at(-1)!.log).toEqual(["hit", "hit", "0.25", "0.5", "0.75", "1", "finished"])
  })

  it("runs what stands at its start once, also when a rollback makes its node again", () => {
    class Tower extends Node.implement(Ringer, {
      make: Effect.gen(function*() {
        const rung = yield* Node.state(0), bells = yield* Node.group("Bells", Bell)
        yield* Node.after(ticks(2), bells.spawn())
        return { rung: rung.get, ring: rung.update(n => n + 1) }
      })
    }) {}
    class Bell extends Node.Service<Bell>()("Bell", {
      make: Effect.gen(function*() {
        const swing = yield* Timeline.make({
          autoplay: true, play: sequence(call(Effect.flatMap(Ringer, ringer => ringer.ring)), wait(ticks(3)))
        })
        yield* Node.connect(swing.finished, () => Node.free)
      })
    }) {}
    const TowerGame = Node.simulation(Tower)
    expect(through(TowerGame, Tower, quiet(8), tower => tower.rung)).toEqual([0, 1, 1, 1, 1, 1, 1, 1])
    everywhere(TowerGame, quiet(8))
  })

  it("starts over in a loop without losing a tick", () => {
    const lamp = player(say => ({
      from: { glow: 0 }, autoplay: true, loop: true,
      play: sequence(call(say("on")), to("glow", 3, ticks(3)), call(say("off")))
    }))
    const seen = lamp.see(...quiet(7))
    expect(seen.map(it => it.at)).toEqual([1, 2, 0, 1, 2, 0, 1])
    expect(seen.at(-1)!.log).toEqual(["on", "off", "on", "off", "on"])
    expect(seen.every(it => it.playing)).toBe(true)
    const stopped = lamp.see(...quiet(4), does(Pad.B), ...quiet(2), does(Pad.C), ...quiet(2), does(Pad.D), ...quiet(3))
    expect(stopped.map(it => it.at)).toEqual([1, 2, 0, 1, 1, 1, 1, 1, 2, 0, 3, 3, 3, 3])
    expect(stopped.at(-1)!.log).toEqual(["on", "off", "on", "off", "on", "finished"])
  })

  it("can wait for good", () => {
    const hold = player(say => ({ autoplay: true, play: sequence(call(say("up")), wait("Infinity")) }))
    expect(hold.see(...quiet(40)).at(-1)).toMatchObject({ playing: true, at: 40, left: Infinity, log: ["up"] })
    expect(hold.see(...quiet(3), does(Pad.D), ...quiet(2)).at(-1)).toMatchObject({ playing: false, log: ["up", "finished"] })
  })

  it("can be over as soon as it starts", () => {
    const blink = player(say => ({ play: call(say("blink")) }))
    expect(blink.see(does(Pad.A), ...quiet(2)).at(-1)).toMatchObject({ playing: false, at: 0, log: ["blink", "finished"] })
  })

  it("lets its calls send it elsewhere", () => {
    class Echo extends Node.Service<Echo>()("Echo", {
      make: Effect.gen(function*() {
        const times = yield* Node.state(0)
        const film: Timeline.Timeline = yield* Timeline.make({
          autoplay: true,
          play: sequence(wait(ticks(2)), call(Effect.gen(function*() {
            yield* times.update(n => n + 1)
            if ((yield* times.get) < 3) yield* film.play
          })), call(times.update(n => n + 10)), wait(ticks(2)))
        })
        return { times: times.get, playing: film.playing }
      })
    }) {}
    const EchoGame = Node.simulation(Echo)
    expect(through(EchoGame, Echo, quiet(9), echo => Effect.all(echo)).map(it => it.times)).toEqual([0, 1, 1, 2, 2, 13, 13, 13, 13])
    everywhere(EchoGame, quiet(9))
  })

  it("says what is wrong with how it is written", () => {
    const wrong = (what: RegExp, options: () => Timeline.Options<string, never>) => expect(() => player(options).open()).toThrow(what)
    wrong(/move "x" at once/, () => ({ from: { x: 0 }, play: parallel(to("x", 5, ticks(8)), sequence(wait(ticks(4)), to("x", 0, ticks(4)))) }))
    wrong(/moves "y", which has no value/, () => ({ from: { x: 0 }, play: to("y", 5, ticks(8)) }))
    wrong(/starts from NaN/, () => ({ from: { x: NaN }, play: to("x", 5, ticks(8)) }))
    wrong(/nothing can come after/, () => ({ play: sequence(wait("Infinity"), wait("1 second")) }))
    wrong(/needs an end/, () => ({ from: { x: 0 }, play: to("x", 1, "Infinity") }))
    wrong(/needs an end/, () => ({ loop: true, play: wait("Infinity") }))
    wrong(/needs an end/, () => ({ loop: true, play: sequence() }))
    expect(() => to("x", NaN, "1 second")).toThrow(/cannot move "x"/)
    expect(() => to("x", 1, "1 second", "soft" as never)).toThrow(/Unknown easing/)
    expect(() => repeat(0, wait("1 second"))).toThrow(/whole number/)
  })
})

describe("a tween", () => {
  class Lift extends Node.Service<Lift>()("Lift", {
    make: Effect.gen(function*() {
      const height = yield* Tween.make(0), spot = yield* Tween.make(Vec2.make(0, 0), Vec2.lerp)
      const arrivals = yield* Node.state(0)
      yield* Node.connect(height.arrived, () => arrivals.update(n => n + 1))
      yield* Node.connect(Input.pressed(Pad.A), () => height.to(1, ticks(4)))
      yield* Node.connect(Input.pressed(Pad.B), () => height.to(0, ticks(2)))
      yield* Node.connect(Input.pressed(Pad.C), () => height.set(8))
      yield* Node.connect(Input.pressed(Pad.D), () => spot.to(Vec2.make(4, 8), ticks(2), "inQuad"))
      return { height: height.get, spot: spot.get, arrivals: arrivals.get }
    })
  }) {}
  const LiftGame = Node.simulation(Lift, { input: [Pad], players: 1 })

  it("turns around from where it is, and says when it is there", () => {
    const script = [does(Pad.A), ...quiet(2), does(Pad.B), ...quiet(3), does(Pad.C), does()]
    const seen = through(LiftGame, Lift, script, lift => Effect.all(lift))
    expect(seen.map(it => it.height)).toEqual([0, .25, .5, .75, .375, 0, 0, 8, 8])
    expect(seen.map(it => it.arrivals)).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1])
    everywhere(LiftGame, script)
  })

  it("glides anything that can be mixed", () => {
    const seen = through(LiftGame, Lift, [does(Pad.D), ...quiet(2)], lift => lift.spot)
    expect(seen).toEqual([{ x: 0, y: 0 }, { x: 1, y: 2 }, { x: 4, y: 8 }])
  })

  it("eases between its ends", () => {
    for (const name of Object.keys(Tween.curves) as Array<keyof typeof Tween.curves>) {
      expect(Tween.sample(1, 10, -.5, name)).toBe(1)
      expect(Tween.sample(1, 10, 2, name)).toBe(10)
    }
    expect(Tween.sample(0, 1, .25, [0, 0, .5, .5])).toBeCloseTo(.25, 8)
    expect(() => Tween.sample(0, 1, .5, [1.1, 0, .5, .5])).toThrow(/Bézier/)
  })
})

it.effect("a page draws both on their way between two ticks", () => Effect.gen(function*() {
  const drawn: number[][] = []
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      const film = yield* Timeline.make({ from: { x: 0 }, autoplay: true, play: to("x", 40, ticks(4)) })
      const fade = yield* Tween.make(0)
      yield* Node.connect(Seat.anyone.pressed(Pad.A), () => fade.to(40, ticks(4)))
      yield* Canvas.paint(() => Effect.map(Effect.all([film.values.x, fade.get]), both => (drawn.push(both), null)))
    })
  }) {}
  const view = Browser.surface(Page, { size: [10, 10] })
  const story = yield* Story.run(view).pipe(Effect.provide(Input.layer(PadKeys)))
  const paint = () => {
    drawn.length = 0
    for (const alpha of [0, .5, 1]) story.paint(view, { alpha })
    return drawn.map(([x, fade]) => [Math.round(x!), Math.round(fade!)])
  }
  yield* story.tick(1)
  expect(paint()).toEqual([[0, 0], [5, 0], [10, 0]])
  // A press takes two ticks: the button goes down in one and up in the next.
  yield* story.press(0, Pad.A)
  expect(paint()).toEqual([[20, 0], [25, 5], [30, 10]])
  yield* story.tick(1)
  expect(paint()).toEqual([[30, 10], [35, 15], [40, 20]])
  yield* story.tick(2)
  expect(paint()).toEqual([[40, 30], [40, 35], [40, 40]])
}).pipe(Effect.scoped, Effect.provide(Canvas.layer)))

describe("a node with a time scale", () => {
  const Keys = { A: Pad.A, B: Pad.B, C: Pad.C, D: Pad.D }
  /** A node with a scale and whatever it plays, which writes down in which tick it hears of what. */
  const scaled = (scale: number, make: (tools: {
    readonly say: (what: string) => Effect.Effect<void>
    readonly scale: Node.TimeScale
    readonly on: (key: keyof typeof Keys, act: Effect.Effect<unknown>) => Effect.Effect<void, never, any>
  }) => Effect.Effect<unknown, never, any>, script: Parameters<typeof everywhere>[1]) => {
    class Scaled extends Node.Service<Scaled>()("Scaled", {
      make: Effect.gen(function*() {
        const log = yield* Node.state<readonly string[]>([])
        const say = (what: string) => log.update(all => [...all, what]) as Effect.Effect<void>
        const now = (what: string) => Effect.flatMap(Node.tick, tick => say(`${tick} ${what}`)) as Effect.Effect<void>
        yield* make({ say: now, scale: yield* Node.timeScale(scale), on: (key, act) => Node.connect(Input.pressed(Keys[key]), () => act) as never })
        return { log: log.get }
      }) as Effect.Effect<{ readonly log: Effect.Effect<readonly string[]> }, never, Node.Making | Node.Listens<never>>
    }) {}
    const Game = Node.simulation(Scaled, { input: [Pad], players: 1 })
    everywhere(Game, script)
    return through(Game, Scaled, script, it => it.log).at(-1)!
  }
  /** The first tick in which this much has passed, at a scale that is a fraction. */
  const when = (time: number, [over, under]: readonly [number, number]) => Math.ceil(time * under / over)
  const round = (value: number) => Math.round(value * 1000) / 1000

  it.each([[1, 10], [1, 2], [1, 3], [1, 1], [3, 1], [40, 1]] as const)("plays a timeline and a tween at %i / %i", (over, under) => {
    const at = (time: number) => when(time, [over, under]), passed = (tick: number) => tick * over / under
    const heard = scaled(over / under, ({ say }) => Effect.gen(function*() {
      const film = yield* Timeline.make({
        from: { x: 0 }, autoplay: true,
        play: sequence(call(say("start")), wait(ticks(2)), call(say("shot")), during(ticks(3), part => say(`burn ${round(part)}`)),
          call(say("out")), to("x", 8, ticks(4)), call(say("there")))
      })
      const fade = yield* Tween.make(0)
      yield* fade.to(10, ticks(5))
      yield* Node.connect(fade.arrived, () => say("faded"))
      yield* Node.connect(film.finished, () => Effect.gen(function*() {
        yield* say(`finished at ${round((yield* film.at) * 60)} with ${yield* film.values.x}, ${yield* film.playing}`)
      }))
      yield* Node.process(Effect.gen(function*() { yield* say(`x ${round(yield* film.values.x)} fade ${round(yield* fade.get)}`) }))
    }), quiet(at(9) + 2))
    const burns = Array.from({ length: at(9) + 2 }, (_, i) => i + 1).flatMap(tick => passed(tick - 1) < 5 && passed(tick) > 2
      ? [`${tick} burn ${round(Math.min(1, (passed(tick) - 2) / 3))}`] : [])
    const calls = heard.filter(it => !it.includes(" x "))
    expect(calls.filter(it => !it.includes("burn") && !it.includes("faded"))).toEqual([
      "0 start", `${at(2)} shot`, `${at(5)} out`, `${at(9)} there`, `${at(9)} finished at 9 with 8, false`
    ])
    expect(calls.filter(it => it.includes("burn"))).toEqual(burns)
    // In a tick that goes past the end of it, it comes before what follows it.
    expect(calls.indexOf(`${at(5)} out`)).toBe(calls.indexOf(`${at(5)} burn 1`) + 1)
    expect(calls.filter(it => it.includes("faded"))).toEqual([`${at(5)} faded`])
    expect(heard.filter(it => it.includes(" x "))).toEqual(Array.from({ length: at(9) + 2 }, (_, i) => i + 1).map(tick =>
      `${tick} x ${round(Math.min(8, Math.max(0, (passed(tick) - 5) * 2)))} fade ${round(Math.min(10, passed(tick) * 2))}`))
  })

  it("goes on from where it is when the scale changes halfway, or stands still", () => {
    const heard = scaled(1, ({ say, scale, on }) => Effect.gen(function*() {
      const film = yield* Timeline.make({ from: { x: 0 }, autoplay: true, play: sequence(to("x", 10, ticks(10)), call(say("there"))) })
      const fade = yield* Tween.make(0)
      yield* fade.to(10, ticks(10))
      yield* Node.connect(fade.arrived, () => say("faded"))
      yield* on("A", scale.set(0.5))
      yield* on("B", scale.hold(0, ticks(3)))
      yield* on("C", scale.set(3))
      yield* on("D", Effect.gen(function*() { yield* say(`${round(yield* film.values.x)} ${round(yield* fade.get)}`) }))
    }), [...quiet(3), does(Pad.A), does(Pad.D), does(Pad.B), does(Pad.D), does(), does(Pad.D), does(Pad.D), does(Pad.C), does(Pad.D), does(), does(Pad.D)])
    // 4 ticks at 1, 2 at a half, 3 that do not count, 2 at a half, and then 3 at once.
    expect(heard).toEqual(["5 4.5 4.5", "7 5 5", "9 5 5", "10 5.5 5.5", "12 9 9", "13 there", "13 faded", "14 10 10"])
  })

  it("starts over in a loop that is shorter than a tick, and loses no call", () => {
    const loop = (scale: number, count: number) => scaled(scale, ({ say }) => Timeline.make({
      autoplay: true, loop: true,
      play: sequence(call(say("a")), wait(ticks(1)), call(say("b")), during(ticks(1), part => say(`c ${round(part)}`)), call(say("d")))
    }), quiet(count))
    // Three ticks pass in each one, and a round takes two.
    expect(loop(3, 3)).toEqual([
      "0 a", "1 b", "1 c 1", "1 d", "1 a", "1 b", "2 c 1", "2 d", "2 a", "2 b", "2 c 1", "2 d", "2 a",
      "3 b", "3 c 1", "3 d", "3 a", "3 b"
    ])
    expect(loop(3, 4).slice(-7)).toEqual(["4 c 1", "4 d", "4 a", "4 b", "4 c 1", "4 d", "4 a"])
    expect(loop(2.5, 2)).toEqual(["0 a", "1 b", "1 c 1", "1 d", "1 a", "2 b", "2 c 1", "2 d", "2 a", "2 b"])
    expect(loop(0.75, 4)).toEqual(["0 a", "2 b", "2 c 0.5", "3 c 1", "3 d", "3 a", "4 b"])
  })

  it("is at the moment of a call while that runs, so the call decides about those after it", () => {
    const sent = (act: (film: () => Timeline.Timeline<"x">) => Effect.Effect<unknown>) =>
      scaled(10, ({ say, on }) => Effect.gen(function*() {
        let film!: Timeline.Timeline<"x">
        const turned = yield* Node.state(false)
        film = yield* Timeline.make({
          from: { x: 0 }, autoplay: true,
          play: sequence(call(say("a")), to("x", 2, ticks(2)), call(Effect.gen(function*() {
            yield* say(`b at ${round((yield* film.at) * 60)}, ${round(yield* film.values.x)}, ${round((yield* film.left) * 60)} left`)
            if (yield* turned.get) return
            yield* turned.set(true)
            yield* act(() => film)
          })), call(say("beside")), wait(ticks(3)), call(say("c")), wait(ticks(2)), call(say("d"), { onSkip: true }))
        })
        yield* Node.connect(film.finished, () => say("finished"))
        yield* on("A", film.resume)
      }), [...quiet(3), does(Pad.A), ...quiet(2)])
    const start = ["0 a", "1 b at 2, 2, 5 left"]
    expect(sent(() => Effect.void)).toEqual([...start, "1 beside", "1 c", "1 d", "1 finished"])
    // What stands at the same moment still runs, and the rest waits.
    expect(sent(film => film().pause)).toEqual([...start, "1 beside", "5 c", "5 d", "5 finished"])
    expect(sent(film => Effect.andThen(film().pause, film().resume))).toEqual([...start, "2 c", "2 d", "2 finished"])
    expect(sent(film => film().play)).toEqual([...start, "1 a", "2 b at 2, 2, 5 left", "2 beside", "2 c", "2 d", "2 finished"])
    expect(sent(film => film().seek(ticks(6)))).toEqual([...start, "2 d", "2 finished"])
    expect(sent(film => film().skip)).toEqual([...start, "1 d", "1 finished"])
  })

  it("pauses where it stands before its turn in a tick, however far that goes", () => {
    // The press in tick 3 comes before the calls of that tick, so it is paused at 6, and goes on from there.
    expect(scaled(3, ({ say, on }) => Effect.gen(function*() {
      const film = yield* Timeline.make({ autoplay: true, play: repeat(4, sequence(wait(ticks(2)), call(say("beat")))) })
      yield* on("A", Effect.andThen(film.pause, Effect.flatMap(film.at, at => say(`at ${round(at * 60)}`))))
      yield* on("B", film.resume)
    }), [...quiet(2), does(Pad.A), does(Pad.B), ...quiet(2)])).toEqual(["1 beat", "2 beat", "2 beat", "3 at 6", "5 beat"])
  })

  /** Random numbers that are the same in each run. */
  const dice = (seed: number) => <A>(of: readonly A[]): A => {
    seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0
    return of[(seed >>> 8) % of.length]!
  }
  it.each(Array.from({ length: 12 }, (_, i) => i + 1))("runs each call once and in order, whatever happens to the scales of two nodes (%i)", seed => {
    const pick = dice(seed), count = 60
    // In sevenths and sixths, so that every product of them is a whole number of parts.
    const outer = [0, 1, 1, 3, 1 / 2], inner = [0, 1, 1 / 3, 2], spell = [1, 1 / 7, 5]
    type Change = readonly ["outer" | "inner" | "spell", number] | readonly ["hold", number, number]
    const changes: readonly (Change | undefined)[] = Array.from({ length: count + 1 }, () => pick([
      undefined, undefined, undefined, ["outer", pick(outer)], ["inner", pick(inner)], ["spell", pick(spell)], ["hold", pick(inner), pick([1, 2, 5])]
    ] as const))
    class Inner extends Node.Service<Inner>()("Inner", {
      make: Effect.gen(function*() {
        const first = yield* Node.timeScale(), second = yield* Node.timeScale(), log = yield* Node.state<readonly string[]>([])
        const say = (what: string) => Effect.flatMap(Node.tick, tick => log.update(all => [...all, `${tick} ${what}`]))
        yield* Timeline.make({
          autoplay: true, loop: true,
          play: sequence(call(say("a")), wait(ticks(1)), call(say("b")), call(say("c")), wait(ticks(2)), call(say("d")), wait(ticks(2)), call(say("e")))
        })
        return { first, second, log: log.get }
      })
    }) {}
    class Outer extends Node.Service<Outer>()("Outer", {
      make: Effect.gen(function*() {
        const world = yield* Node.timeScale(), below = yield* Inner.add("Inner")
        return { world, below }
      })
    }) {}
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        const { world, below } = yield* Outer.add("Outer")
        yield* Node.process(Effect.flatMap(Node.tick, tick => {
          const change = changes[tick]
          if (!change) return Effect.void
          if (change[0] === "hold") return below.first.hold(change[1], ticks(change[2]))
          return { outer: world, inner: below.first, spell: below.second }[change[0]].set(change[1])
        }))
        return { log: below.log }
      })
    }) {}

    // The same counted by hand, one tick after another, in parts of 1 / 42.
    let around = 1, set = 1, held: { readonly scale: number; readonly due: number } | undefined, other = 1, above = 0, time = 0
    const expected = ["0 a"]
    let next = 1
    const marks = [["a", 0], ["b", 1], ["c", 1], ["d", 3], ["e", 5]] as const, momentOf = (at: number) => Math.floor(at / 5) * 5 + marks[at % 5]![1]
    for (let tick = 1; tick <= count; tick++) {
      time += Math.round(around * (held?.scale ?? set) * other * 42)
      above += Math.round(around * 42)
      if (held && above >= held.due) held = undefined
      for (; momentOf(next) * 42 <= time; next++) expected.push(`${tick} ${marks[next % 5]![0]}`)
      const change = changes[tick]
      if (!change) continue
      if (change[0] === "outer") around = change[1]
      if (change[0] === "spell") other = change[1]
      if (change[0] === "inner") [set, held] = [change[1], undefined]
      if (change[0] === "hold") held = { scale: change[1], due: above + change[2] * 42 }
    }
    const Game = Node.simulation(Root)
    everywhere(Game, quiet(count))
    expect(through(Game, Root, quiet(count), root => root.log).at(-1)).toEqual(expected)
  })
})

it.effect("a page shows what stands still where it is, and what is slow on a shorter way", () => Effect.gen(function*() {
  const drawn: number[][] = []
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.fnUntraced(function*() {
      const scale = yield* Node.timeScale(0.5), fade = yield* Tween.make(0)
      const film = yield* Timeline.make({ from: { x: 0 }, autoplay: true, play: to("x", 100, ticks(10)) })
      yield* fade.to(10, ticks(10))
      yield* Canvas.paint(() => Effect.map(Effect.all([film.values.x, fade.get]), both => (drawn.push(both), null)))
      return { scale }
    })
  }) {}
  const view = Browser.surface(Page, { size: [10, 10] }), story = yield* Story.run(view)
  const paint = () => {
    drawn.length = 0
    for (const alpha of [0, .5, 1]) story.paint(view, { alpha })
    return drawn.map(both => both.map(value => Math.round(value * 1e6) / 1e6))
  }
  yield* story.tick(4)
  expect(paint()).toEqual([[15, 1.5], [17.5, 1.75], [20, 2]])
  yield* story.click(Page, page => page.scale.set(0))
  // The display is still on its way to this tick.
  expect(paint()).toEqual([[15, 1.5], [17.5, 1.75], [20, 2]])
  yield* story.tick(3)
  expect(paint()).toEqual([[20, 2], [20, 2], [20, 2]])
  yield* story.click(Page, page => page.scale.set(3))
  yield* story.tick()
  expect(paint()).toEqual([[20, 2], [35, 3.5], [50, 5]])
  // It comes to its end in the middle of the second one after that.
  yield* story.tick(2)
  expect(paint()).toEqual([[80, 8], [95, 9.5], [100, 10]])
}).pipe(Effect.scoped, Effect.provide(Canvas.layer)))
