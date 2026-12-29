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
      yield* Node.connect(Input.pressed(Pad.E), () => height.to(1, ticks(4), "outBack"))
      yield* Node.connect(Input.pressed(Pad.F), () => height.to(0, ticks(4), "outElastic"))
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

  it("goes past where it is sent with back and elastic, and arrives exactly there", () => {
    const script = [does(Pad.E), ...quiet(4), does(Pad.F), ...quiet(4)]
    const seen = through(LiftGame, Lift, script, lift => Effect.all(lift))
    expect(seen.map(it => Math.round(it.height * 100))).toEqual([0, 82, 109, 106, 100, 100, 9, -2, -1, 0])
    expect([seen[4]!.height, seen[9]!.height]).toEqual([1, 0])
    expect(seen.at(-1)!.arrivals).toBe(2)
    everywhere(LiftGame, script)
  })

  it("eases between its ends", () => {
    for (const name of Object.keys(Tween.curves) as Array<keyof typeof Tween.curves>) {
      expect([Tween.curves[name](0), Tween.curves[name](1)]).toEqual([0, 1])
      expect(Tween.sample(1, 10, -.5, name)).toBe(1)
      expect(Tween.sample(1, 10, 2, name)).toBe(10)
    }
    expect(Tween.sample(0, 1, .25, [0, 0, .5, .5])).toBeCloseTo(.25, 8)
    expect(() => Tween.sample(0, 1, .5, [1.1, 0, .5, .5])).toThrow(/Bézier/)
  })

  it("eases as the published curves do", () => {
    // What the formulas of easings.net give after 20% and after 70% of the time.
    for (const [name, at20, at70] of [
      ["inSine", 4.8943, 54.601], ["outSine", 30.9017, 89.1007], ["inOutSine", 9.5492, 79.3893],
      ["inExpo", .3906, 12.5], ["outExpo", 75, 99.2188], ["inOutExpo", .7813, 96.875],
      ["inBack", -4.6451, 9.2868], ["outBack", 70.5802, 108.02], ["inOutBack", -9.2556, 107.8833],
      ["inElastic", -.1953, 12.5], ["outElastic", 112.5, 100.3906], ["inOutElastic", -.3906, 97.6061],
      ["inBounce", 6, 31.9375], ["outBounce", 30.25, 93.0625], ["inOutBounce", 11.375, 95.5]
    ] as const) {
      expect(Tween.sample(0, 100, .2, name), name).toBeCloseTo(at20, 3)
      expect(Tween.sample(0, 100, .7, name), name).toBeCloseTo(at70, 3)
    }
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
