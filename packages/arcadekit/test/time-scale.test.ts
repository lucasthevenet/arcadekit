/** `Node.timeScale`: what goes by the time of a node, how far, and what goes on while that time stands still. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Mode, Node, Player, Session } from "arcadekit"
import { Ability } from "arcadekit/abilities"
import { Behavior } from "arcadekit/ai"
import { Animation } from "arcadekit/animation"
import { Browser, Canvas } from "arcadekit/browser"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Story } from "arcadekit/testing"
import { Timeline, Tween } from "arcadekit/timeline"
import { does, everywhere, quiet, through, ticks } from "./everywhere.ts"

const { call, during, sequence, to, wait } = Timeline
const Pad = Input.actions("Pad", { A: Input.button(), B: Input.button(), C: Input.button(), D: Input.button() })
const PadKeys = Input.bind(Pad, { A: [], B: [], C: [], D: [] })
/** How fast time goes for the actor from the next tick on. */
class Speed extends Message.player("Speed", { to: Schema.Finite }) {}
const speed = (to: number) => does(new Speed({ to }))

type Making = Node.Current | Node.Making | Node.Wiring
type Seen<A> = Effect.Effect<A, never, Node.Current>
type Script = Parameters<typeof everywhere>[1]

/**
 * A game with one actor, which goes at a speed that the player sets. Gives what the actor offers after each tick, and checks
 * that every checkpoint and every rollback goes on the same, also for an actor that joins later and is made again.
 */
const acting = <A>(first: number, make: Effect.Effect<Seen<A>, never, any>) => {
  // It may listen to the player too. The games below list all of that.
  class Actor extends Node.Service<Actor>()("Actor", {
    make: Effect.map(make as Effect.Effect<Seen<A>, never, Making>, seen => ({ seen }))
  }) {}
  const stage = <B>(inside: Effect.Effect<B, never, Making>) => Effect.gen(function*() {
    const speed = yield* Node.state(first)
    yield* Node.connect(Node.told(Speed), ({ to }) => speed.set(to))
    return yield* Node.box("Slow", Node.timeScale(speed.get), inside)
  })
  class Stage extends Node.Service<Stage>()("Stage", { make: stage(Actor.add("Actor")) }) {}
  class Later extends Node.Service<Later>()("Later", {
    make: stage(Effect.gen(function*() {
      const actors = yield* Node.group("Actors", Actor)
      yield* Node.after(ticks(2), actors.spawn())
    }))
  }) {}
  const options = { input: [Pad], accepts: [Speed], players: 1 } as const
  const Game = Node.simulation(Stage, options), LaterGame = Node.simulation(Later, options)
  const run = (...script: Script) => through(Game, Stage, script, stage => stage.seen)
  return {
    /** Only what it offers, for a script that is too long to go back to each of its ticks. */
    run,
    see: (...script: Script) => {
      everywhere(Game, script)
      everywhere(LaterGame, [...quiet(2), ...script])
      return run(...script)
    }
  }
}
/** In ticks at normal speed, without the hair that a scale is rounded up by. */
const inTicks = (seconds: number) => Math.round(seconds * 60 * 1e4) / 1e4
/** How far its time has come, by its own `Node.delta`. */
const clock = Effect.gen(function*() {
  const time = yield* Node.state(0)
  yield* Node.process(Effect.flatMap(Node.delta, seconds => time.update(time => time + seconds)))
  return Effect.map(time.get, inTicks)
})
class Clock extends Node.Service<Clock>()("Clock", { make: Effect.map(clock, time => ({ time })) }) {}

describe("the speed of a node", () => {
  it("is asked once a tick, before anything else runs, and counts for all that is below", () => {
    expect(acting(1, clock).see(does(), speed(0.5), does(), does(), speed(0), does(), does(), speed(2), does(), does()))
      .toEqual([1, 2, 2.5, 3, 3.5, 3.5, 3.5, 3.5, 5.5, 7.5])
    // It is set after the timers and before the actor has its turn, in the middle of the third tick.
    class Middle extends Node.Service<Middle>()("Middle", {
      make: Effect.gen(function*() {
        const speed = yield* Node.state(1)
        yield* Node.process(Effect.flatMap(Node.tick, tick => tick === 3 ? speed.set(0) : Effect.void))
        return yield* Node.box("Slow", Node.timeScale(speed.get), Clock.add("Clock"))
      })
    }) {}
    const Game = Node.simulation(Middle)
    expect(through(Game, Middle, quiet(5), middle => middle.time)).toEqual([1, 2, 3, 3, 3])
    everywhere(Game, quiet(5))
  })

  it("is that of the nodes above times its own, and of no other node", () => {
    class Half extends Node.Service<Half>()("Half", {
      make: Effect.gen(function*() {
        const pace = yield* Node.timeScale(0.5), time = yield* clock
        const quarter = yield* Node.box("Quarter", Node.timeScale(0.5), Clock.add("Clock"))
        const fast = yield* Node.box("Fast", Node.timeScale(6), Clock.add("Clock"))
        const below = yield* Clock.add("Below")
        return { all: Effect.all([pace, time, quarter.time, fast.time, below.time]) }
      })
    }) {}
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        const { all } = yield* Half.add("Half"), sibling = yield* Clock.add("Sibling")
        // What is declared in a box is of the node that writes it, and only what is added goes by the time of the box.
        const [written, added] = yield* Node.box("Slow", Node.timeScale(0.25), Effect.all([clock, Clock.add("Clock")]))
        return { all: Effect.all([all, sibling.time, written, added.time]) }
      })
    }) {}
    const Game = Node.simulation(Root)
    expect(through(Game, Root, quiet(8), root => root.all).at(-1)).toEqual([[0.5, 4, 2, 24, 4], 8, 8, 2])
    everywhere(Game, quiet(8))
  })

  it("stops for as long as a timer beside it runs", () => {
    class Ring extends Node.Service<Ring>()("Ring", {
      make: Effect.gen(function*() {
        const stop = yield* Node.timer("100 millis")
        yield* Node.connect(Input.pressed(Pad.A), () => stop.start())
        return yield* Node.box("Stage", Node.timeScale(Effect.map(stop.left, left => left > 0 ? 0 : 1)), Clock.add("Clock"))
      })
    }) {}
    const Game = Node.simulation(Ring, { input: [Pad], players: 1 }), script = [does(), does(Pad.A), ...quiet(8)]
    expect(through(Game, Ring, script, ring => ring.time)).toEqual([1, 2, 2, 2, 2, 2, 2, 2, 3, 4])
    everywhere(Game, script)
  })

  it("lets a node hear while it stands still, and do nothing by itself", () => {
    const seen = acting(0, Effect.gen(function*() {
      const heard = yield* Node.state(0), turns = yield* Node.state(0), rang = yield* Node.signal()
      yield* Node.connect(Input.pressed(Pad.A), rang.emit)
      yield* Node.connect(rang, () => heard.update(n => n + 1))
      yield* Node.process(turns.update(n => n + 1))
      return Effect.all([heard.get, turns.get])
    })).see(does(Pad.A), does(), does(Pad.A), speed(3), does(), does())
    // At any speed but 0 it has one turn in a tick.
    expect(seen).toEqual([[1, 0], [1, 0], [2, 0], [2, 0], [2, 1], [2, 2]])
  })

  it("is a normal one while a node is made, since that may happen again at another speed", () => {
    class Born extends Node.Service<Born>()("Born", {
      make: Effect.gen(function*() {
        const seconds = yield* Node.delta, pace = yield* yield* Node.timeScale(1)
        // It was declared at the speed of the nodes above, and goes on from there.
        return { made: [inTicks(seconds), pace], time: yield* clock }
      })
    }) {}
    class Nest extends Node.Service<Nest>()("Nest", {
      make: Effect.gen(function*() {
        const all = yield* Node.box("Slow", Node.timeScale(0.5), Effect.gen(function*() {
          const born = yield* Node.group("Born", Born)
          yield* Node.after(ticks(3), born.spawn())
          return born.all
        }))
        return { all: Effect.flatMap(all, Effect.forEach(({ made, time }) => Effect.map(time, time => [...made, time]))) }
      })
    }) {}
    const Game = Node.simulation(Nest)
    expect(through(Game, Nest, quiet(5), nest => nest.all)).toEqual([[], [], [[1, 1, 0]], [[1, 1, 0.5]], [[1, 1, 1]]])
    everywhere(Game, quiet(5))
  })

  it("is refused when it makes no sense", () => {
    const open = (make: Effect.Effect<unknown, never, any>) => {
      class Odd extends Node.Service<Odd>()("Odd", { make: Effect.asVoid(make as Effect.Effect<unknown, never, Making>) }) {}
      class Root extends Node.Service<Root>()("Root", { make: Effect.asVoid(Odd.add("Odd")) }) {}
      return () => through(Node.simulation(Root), Root, quiet(1), () => Effect.void)
    }
    for (const scale of [-1, NaN, Infinity]) {
      const message = new RegExp(`Root/Odd has a time scale of ${scale}`)
      expect(open(Node.timeScale(scale))).toThrow(message)
      expect(open(Node.timeScale(Effect.succeed(scale)))).toThrow(message)
    }
    expect(open(Effect.andThen(Node.timeScale(1), Node.timeScale(0.5)))).toThrow(/Root\/Odd has a time scale already/)
    expect(open(Mode.make<{ On: void }>()("Phase", "On", () => ({ On: Node.timeScale(0.5) }))))
      .toThrow(/Root\/Odd\/.*is a mode, which goes by the time of its node/)
  })
})

describe("a timer in the time of its node", () => {
  /** The ticks in which it ran. */
  const noted = (timer: (note: Effect.Effect<void, never, Node.Current>) => Effect.Effect<Node.Timer, never, Making>) => Effect.gen(function*() {
    const at = yield* Node.state<readonly number[]>([])
    yield* timer(Effect.flatMap(Node.tick, tick => at.update(all => [...all, tick])))
    return at.get
  })

  it.each([[1, 6], [0.5, 12], [1 / 3, 18], [1.5, 4], [2, 3], [4, 2], [100, 1]])("is due after six ticks of it: at %d in tick %i", (scale, due) => {
    expect(acting(scale, noted(note => Node.after(ticks(6), note))).see(...quiet(due + 6)).at(-1)).toEqual([due])
  })

  it("waits while time stands still, and has the rest left after that", () => {
    const timer = Effect.gen(function*() {
      const rang = yield* Node.state(0), timer = yield* Node.after(ticks(3), rang.set(1))
      return Effect.all([Effect.map(timer.left, inTicks), rang.get])
    })
    expect(acting(1, timer).see(speed(0), ...quiet(3), speed(0.5), ...quiet(4)))
      .toEqual([[2, 0], [2, 0], [2, 0], [2, 0], [2, 0], [1.5, 0], [1, 0], [0.5, 0], [0, 1]])
  })

  it("counts a tenth without an error that adds up", () => {
    expect(acting(0.1, noted(note => Node.after("1 second", note))).run(...quiet(620)).at(-1)).toEqual([600])
    // Every thirty ticks, also after two hundred times.
    const often = acting(0.1, noted(note => Node.every(ticks(3), note))).run(...quiet(6000)).at(-1)!
    expect(often).toEqual(Array.from({ length: 200 }, (_, i) => (i + 1) * 30))
  })

  it.each([
    [3, 1, [3, 6, 9, 12, 15, 18]], [3, 2, [1, 3, 4, 6, 7, 9]], [2, 3, [0, 1, 2, 2, 3, 4]], [0.5, 2, [0, 0, 0, 1, 1, 1]],
    [1.5, 1, [1, 3, 4, 6, 7, 9]], [1, 2, [0, 1, 1, 2, 2, 3]]
  ])("comes due as often as its time has passed: at %d every %i ticks", (scale, every, counts) => {
    expect(acting(scale, noted(note => Node.every(ticks(every), note))).see(...quiet(6)).map(all => all.length)).toEqual(counts)
  })

  it("runs no more in a tick in which its own handler stops it, starts it over or ends its node", () => {
    const stopped = Effect.gen(function*() {
      const runs = yield* Node.state(0)
      const timer: Node.Timer = yield* Node.every(ticks(1), Effect.gen(function*() {
        yield* runs.update(n => n + 1)
        if ((yield* runs.get) === 2) yield* timer.stop
      }))
      return runs.get
    })
    expect(acting(3, stopped).see(...quiet(3))).toEqual([2, 2, 2])
    const over = Effect.gen(function*() {
      const runs = yield* Node.state(0)
      const timer: Node.Timer = yield* Node.every(ticks(1), Effect.andThen(runs.update(n => n + 1), Effect.suspend(() => timer.start())))
      return runs.get
    })
    expect(acting(3, over).see(...quiet(3))).toEqual([1, 2, 3])

    class Bell extends Node.Service<Bell>()("Bell", {
      make: Effect.gen(function*() {
        yield* Node.timeScale(3)
        const rang = yield* Node.signal()
        yield* Node.every(ticks(1), Effect.andThen(rang.emit(), Node.free))
        return { rang }
      })
    }) {}
    class Tower extends Node.Service<Tower>()("Tower", {
      make: Effect.gen(function*() {
        const { rang } = yield* Bell.add("Bell"), rings = yield* Node.state(0)
        yield* Node.connect(rang, () => rings.update(n => n + 1))
        return { rings: rings.get }
      })
    }) {}
    expect(through(Node.simulation(Tower), Tower, quiet(3), tower => tower.rings)).toEqual([1, 1, 1])
  })
})

describe("a timeline in the time of its node", () => {
  /** Plays a timeline, says what happened and hears the buttons. */
  const film = (options: (say: (what: string) => Effect.Effect<void>) => Timeline.Options<"x", never>) => Effect.gen(function*() {
    const log = yield* Node.state<readonly string[]>([]), say = (what: string) => log.update(all => [...all, what])
    const film = yield* Timeline.make(options(say))
    yield* Node.connect(film.finished, () => say("finished"))
    yield* Node.connect(Input.pressed(Pad.A), () => film.play)
    yield* Node.connect(Input.pressed(Pad.B), () => film.pause)
    yield* Node.connect(Input.pressed(Pad.C), () => film.resume)
    yield* Node.connect(Input.pressed(Pad.D), () => film.seek(ticks(4)))
    return Effect.all({ at: Effect.map(film.at, inTicks), x: Effect.map(film.values.x, x => Math.round(x * 1e4) / 1e4), log: log.get })
  })
  const gate = film(say => ({
    from: { x: 0 }, autoplay: true,
    play: sequence(call(say("start")), to("x", 6, ticks(3)), call(say("half")), during(ticks(3), part => say(part.toFixed(2))), call(say("done")))
  }))

  it("has come as far as that time, and says the same", () => {
    const seen = acting(0.5, gate).see(...quiet(14))
    expect(seen.map(it => it.at)).toEqual([0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6, 6])
    expect(seen.map(it => it.x)).toEqual([1, 2, 3, 4, 5, 6, 6, 6, 6, 6, 6, 6, 6, 6])
    expect(seen.map(it => it.log.length)).toEqual([1, 1, 1, 1, 1, 2, 3, 4, 5, 6, 7, 10, 10, 10])
    expect(seen.at(-1)!.log).toEqual(["start", "half", "0.17", "0.33", "0.50", "0.67", "0.83", "1.00", "done", "finished"])
  })

  it("runs each call once and in order at a speed that no tick is a part of", () => {
    const seen = acting(0.3, gate).see(...quiet(22))
    expect(seen.at(-1)!.log.filter(it => isNaN(Number(it)))).toEqual(["start", "half", "done", "finished"])
    expect(seen.findIndex(it => it.log.includes("half"))).toBe(9)
    expect(seen.findIndex(it => it.log.includes("finished"))).toBe(19)
    const parts = seen.at(-1)!.log.map(Number).filter(part => part >= 0)
    expect(parts).toEqual(parts.toSorted((a, b) => a - b))
    expect(parts.at(-1)).toBe(1)
  })

  it("runs all that a fast tick comes past, and a part that takes time as far as it has come", () => {
    const at = (scale: number, count: number) => acting(scale, gate).see(...quiet(count)).map(it => it.log)
    expect(at(3, 3)).toEqual([["start", "half"], ["start", "half", "1.00", "done", "finished"], ["start", "half", "1.00", "done", "finished"]])
    expect(at(4, 2)).toEqual([["start", "half", "0.33"], ["start", "half", "0.33", "1.00", "done", "finished"]])
    expect(at(50, 2)).toEqual([["start", "half", "1.00", "done", "finished"], ["start", "half", "1.00", "done", "finished"]])
  })

  it("pauses, goes on and is sought where it was in that time", () => {
    const run = (...script: Script) => acting(0.5, gate).see(...script)
    const paused = run(...quiet(3), does(Pad.B), ...quiet(2), does(Pad.C), ...quiet(3))
    expect(paused.map(it => it.at)).toEqual([0.5, 1, 1.5, 1.5, 1.5, 1.5, 1.5, 2, 2.5, 3])
    expect(paused.at(-1)!.log).toEqual(["start", "half"])
    const sought = run(...quiet(3), does(Pad.D), ...quiet(5))
    expect(sought.map(it => it.at)).toEqual([0.5, 1, 1.5, 4, 4.5, 5, 5.5, 6, 6])
    expect(sought.at(-1)!.log).toEqual(["start", "0.50", "0.67", "0.83", "1.00", "done", "finished"])
    // It starts over at any time, and what is at its start runs at once.
    const again = run(speed(0), ...quiet(2), does(Pad.A), does(), speed(1), ...quiet(6))
    expect(again.map(it => it.at)).toEqual([0.5, 0.5, 0.5, 0, 0, 0, 1, 2, 3, 4, 5, 6])
    expect(again[3]!.log).toEqual(["start", "start"])
    expect(again.at(-1)!.log).toEqual(["start", "start", "half", "0.33", "0.67", "1.00", "done", "finished"])
  })

  it("starts over in a loop at any speed, more than once in a tick if it has to", () => {
    const lamp = film(say => ({ from: { x: 0 }, autoplay: true, loop: true, play: sequence(call(say("on")), to("x", 3, ticks(3)), call(say("off"))) }))
    const at = (scale: number, count: number) => acting(scale, lamp).see(...quiet(count))
    const slow = at(0.5, 8), fast = at(2, 4), faster = at(7, 2)
    expect(slow.map(it => it.at)).toEqual([0.5, 1, 1.5, 2, 2.5, 0, 0.5, 1])
    expect(slow.map(it => it.log.length)).toEqual([1, 1, 1, 1, 1, 3, 3, 3])
    expect(fast.map(it => it.at)).toEqual([2, 1, 0, 2])
    expect(fast.map(it => it.log.length)).toEqual([1, 3, 5, 5])
    expect(faster.map(it => it.at)).toEqual([1, 2])
    expect(faster.map(it => it.log)).toEqual([["on", "off", "on", "off", "on"], ["on", "off", "on", "off", "on", "off", "on", "off", "on"]])
  })

  it("counts on when it was declared before the scale of its node", () => {
    class Fuse extends Node.Service<Fuse>()("Fuse", {
      make: Effect.gen(function*() {
        const film = yield* Timeline.make({ autoplay: true, play: wait(ticks(4)) })
        yield* Node.timeScale(0.5)
        return { at: Effect.map(film.at, inTicks) }
      })
    }) {}
    class Bench extends Node.Service<Bench>()("Bench", {
      make: Effect.gen(function*() {
        const fuses = yield* Node.group("Fuses", Fuse)
        yield* Node.after(ticks(3), fuses.spawn())
        return { at: Effect.flatMap(fuses.all, Effect.forEach(fuse => fuse.at)) }
      })
    }) {}
    const Game = Node.simulation(Bench)
    expect(through(Game, Bench, quiet(6), bench => bench.at)).toEqual([[], [], [0], [0.5], [1], [1.5]])
    everywhere(Game, quiet(6))
  })
})

describe("what else goes by the time of its node", () => {
  it("a tween glides that far, and arrives once", () => {
    const glide = Effect.gen(function*() {
      const height = yield* Tween.make(0), arrivals = yield* Node.state(0)
      yield* Node.connect(height.arrived, () => arrivals.update(n => n + 1))
      yield* Node.connect(Input.pressed(Pad.A), () => height.to(1, ticks(4)))
      return Effect.all([Effect.map(height.get, height => Math.round(height * 1e4) / 1e4), arrivals.get])
    })
    expect(acting(0.5, glide).see(does(Pad.A), speed(0), ...quiet(2), speed(0.5), ...quiet(8))).toEqual([
      [0, 0], [0.125, 0], [0.125, 0], [0.125, 0], [0.125, 0], [0.25, 0], [0.375, 0], [0.5, 0], [0.625, 0], [0.75, 0], [0.875, 0], [1, 1], [1, 1]
    ])
    expect(acting(3, glide).see(does(Pad.A), ...quiet(3))).toEqual([[0, 0], [0.75, 0], [1, 1], [1, 1]])
    expect(acting(0.3, glide).see(does(Pad.A), ...quiet(16)).map(([, arrivals]) => arrivals)).toEqual([...Array(14).fill(0), 1, 1, 1])
  })

  it("an ability cools down, gets its charges back and casts", () => {
    const kit = Effect.gen(function*() {
      const done = yield* Node.state(0)
      const kit = yield* Ability.make<{ Dash: void; Hop: void; Blast: void }>()("Kit", {}, () => ({
        Dash: { cooldown: ticks(3), cast: call(Effect.void) },
        Hop: { charges: { max: 2, every: ticks(2) }, cast: call(Effect.void) },
        Blast: { cast: sequence(wait(ticks(2)), call(done.update(n => n + 1))) }
      }))
      yield* Node.connect(Input.pressed(Pad.A), () => Effect.ignore(kit.cast("Dash")))
      yield* Node.connect(Input.pressed(Pad.B), () => Effect.ignore(kit.cast("Hop")))
      yield* Node.connect(Input.pressed(Pad.C), () => Effect.ignore(kit.cast("Blast")))
      return Effect.all({
        cools: Effect.map(kit.refusal("Dash"), no => no && "left" in no && no.left !== null ? inTicks(no.left) : 0),
        hops: Effect.map(kit.charges("Hop"), ({ count, next }) => next === undefined ? [count] : [count, inTicks(next)]),
        done: done.get
      })
    })
    const see = (scale: number, ...script: Script) => acting(scale, kit).see(...script)
    expect(see(0.5, does(Pad.A), ...quiet(6)).map(it => it.cools)).toEqual([3, 2.5, 2, 1.5, 1, 0.5, 0])
    expect(see(1, does(Pad.A), speed(0), ...quiet(3), speed(1), ...quiet(2)).map(it => it.cools)).toEqual([3, 2, 2, 2, 2, 2, 1, 0])
    expect(see(0.5, does(Pad.B), does(Pad.B), ...quiet(7)).map(it => it.hops))
      .toEqual([[1, 2], [0, 1.5], [0, 1], [0, 0.5], [1, 2], [1, 1.5], [1, 1], [1, 0.5], [2]])
    // In a fast tick one is back before the next cast, which then starts the wait anew.
    expect(see(3, does(Pad.B), does(Pad.B), ...quiet(2)).map(it => it.hops)).toEqual([[1, 2], [1, 2], [2], [2]])
    expect(see(0.5, does(Pad.C), ...quiet(5)).map(it => it.done)).toEqual([0, 0, 0, 0, 1, 1])
  })

  const Legs = Animation.model({
    initial: "Walk", clips: { Walk: { ticks: 4, markers: { Step: 2 } }, Jump: { ticks: 3, blend: 2, next: "Walk" } }
  })

  it("an animation plays, fades and passes its markers", () => {
    const legs = Effect.gen(function*() {
      const legs = yield* Animation.add("Legs", Legs), heard = yield* Node.state<readonly string[]>([])
      yield* Node.connect(legs.markers.Step, () => heard.update(all => [...all, "step"]))
      yield* Node.connect(legs.ended, clip => heard.update(all => [...all, clip]))
      yield* Node.connect(Input.pressed(Pad.A), () => legs.play("Jump"))
      return Effect.all({
        pose: Effect.map(legs.pose, pose => pose.map(({ name, time, weight }) => [name, inTicks(time), Math.round(weight * 1e4) / 1e4])),
        heard: heard.get
      })
    })
    const slow = acting(0.5, legs).see(...quiet(4), does(Pad.A), speed(0), ...quiet(3))
    expect(slow.map(it => it.pose[0]![1])).toEqual([0.5, 1, 1.5, 2, 0.5, 1, 1, 1, 1])
    expect(slow.map(it => it.heard.length)).toEqual([0, 0, 0, 1, 1, 1, 1, 1, 1])
    // It is a quarter of the way into a fade of two ticks after one, and what it came from walks on.
    expect(slow[4]!.pose).toEqual([["Jump", 0.5, 0.25], ["Walk", 2.5, 0.75]])
    expect(slow[8]!.pose).toEqual([["Jump", 1, 0.5], ["Walk", 3, 0.5]])
    // At 6 it comes past the marker at 2 in the first tick, and past those at 6 and 10 in the second.
    expect(acting(6, legs).see(...quiet(2)).at(-1)!.heard).toEqual(["step", "step", "step"])
    expect(acting(1.5, legs).see(does(Pad.A), does()).at(-1)!.heard).toEqual(["Jump"])
  })

  it("a behavior tree waits that long", () => {
    const mind = Effect.gen(function*() {
      const begun = yield* Node.state(0)
      const { elapsed } = yield* Behavior.make(Behavior.sequence(
        Behavior.action("Begin", begun.update(n => n + 1)), Behavior.wait("Rest", ticks(2))
      ))
      return Effect.all([begun.get, Effect.map(elapsed, inTicks)])
    })
    expect(acting(1, mind).see(...quiet(4))).toEqual([[1, 1], [1, 2], [1, 0], [2, 1]])
    expect(acting(0.5, mind).see(...quiet(6))).toEqual([[1, 0.5], [1, 1], [1, 1.5], [1, 2], [1, 0], [2, 0.5]])
    expect(acting(1, mind).see(speed(0), ...quiet(3), speed(1), does())).toEqual([[1, 1], [1, 1], [1, 1], [1, 1], [1, 1], [1, 2]])
  })

  it("a system of a world is told how much a tick stands for", () => {
    const Spot = Component.struct("Spot", { x: Field.f64() })
    const Drift = System.define("Drift", { phase: Phase.motion, query: Query.make({ write: { spot: Spot } }) })
      .make(({ rows, dt }) => { rows.forEach(row => { row.spot.x += dt }) })
    const Sea = World.define({ components: [Spot], systems: [Drift] }), Buoy = Prefab.make("Buoy", { spot: Spot })
    const spots = Query.make({ read: { spot: Spot } })
    const sea = Effect.gen(function*() {
      const sea = yield* World.add("Sea", Sea, sea => void sea.spawn(Buoy, { spot: { x: 0 } }))
      return Effect.map(sea.view, sea => inTicks(sea.rows(spots)[0]!.spot.x))
    })
    expect(acting(0.5, sea).see(...quiet(2), speed(0), ...quiet(2), speed(4), does())).toEqual([0.5, 1, 1.5, 1.5, 1.5, 1.5, 5.5])
  })
})

describe("a page", () => {
  const open = <A>(test: Effect.Effect<A, unknown, any>) =>
    Effect.runPromise(test.pipe(Effect.provide(Canvas.layer), Effect.scoped) as Effect.Effect<A>)
  const Legs = Animation.model({ initial: "Walk", clips: { Walk: { ticks: 1000 } } })
  /** Goes at the speed that the player gave it last. */
  class Fighter extends Node.Service<Fighter>()("Fighter", {
    make: Effect.gen(function*() {
      const speed = yield* Node.state(1)
      const pace = yield* Node.timeScale(speed.get), time = yield* clock
      yield* Node.connect(Player.anyone.pressed(Pad.A), () => speed.set(0))
      yield* Node.connect(Player.anyone.pressed(Pad.B), () => speed.set(0.5))
      yield* Node.connect(Player.anyone.pressed(Pad.C), () => speed.set(3))
      return { pace, time }
    })
  }) {}
  const Game = Node.simulation(Fighter, { input: [Pad] })

  it("shows a node in the time of that node, and nothing trembles or jumps when that changes", () => open(Effect.gen(function*() {
    let drawn: readonly number[] = [], frames: number[] = []
    class FighterView extends Node.Service<FighterView>()("FighterView", {
      make: Effect.fnUntraced(function*(fighter: Node.Observed<typeof Fighter>) {
        yield* Node.timeScale(fighter.pace)
        const legs = yield* Animation.add("Legs", Legs), fade = yield* Tween.make(0)
        const film = yield* Timeline.make({ from: { x: 0 }, autoplay: true, play: to("x", 1000, ticks(1000)) })
        yield* fade.to(1000, ticks(1000))
        yield* Node.frame(seconds => Effect.sync(() => void frames.push(inTicks(seconds))))
        const pose = Node.between(legs.pose, Animation.mix), time = Node.between(fighter.time)
        yield* Canvas.paint(() => Effect.map(Effect.all([pose, film.values.x, fade.get, time]), ([[leg], ...others]) => {
          drawn = [inTicks(leg!.time), ...others.map(n => Math.round(n * 1e4) / 1e4)]
          return null
        }))
      })
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        yield* Node.follow(Fighter, FighterView, { in: yield* Session.add("Match", Game) })
      })
    }) {}
    const view = Browser.surface(Page, { size: [10, 10] })
    const story = yield* Story.run(view).pipe(Effect.provide(Input.layer(PadKeys)))
    const at = (alpha: number) => {
      story.paint(view, { alpha })
      return drawn
    }
    /** How far each of them has gone in the middle and at the end of the picture of a tick, and what a frame is told. */
    const moves = Effect.fnUntraced(function*() {
      const before = at(1)
      yield* story.tick()
      const start = at(0), since = (now: readonly number[]) => now.map((n, i) => Math.round((n - start[i]!) * 1e4) / 1e4)
      // The end of one tick is the start of the next one.
      expect(start).toEqual(before)
      frames = []
      yield* story.display(1 / 60)
      return [since(at(0.5)), since(at(1)), frames]
    })
    const by = (step: number) => [Array(4).fill(step / 2), Array(4).fill(step), step > 0 ? [step] : []]
    yield* story.tick(3)
    expect(yield* moves()).toEqual(by(1))
    for (const [button, step] of [[Pad.A, 0], [Pad.B, 0.5], [Pad.A, 0], [Pad.C, 3]] as const) {
      // The press is heard in one tick, and the next one goes at the new speed.
      yield* story.hold(0, button, true)
      yield* moves()
      yield* story.hold(0, button, false)
      yield* moves()
      for (let i = 0; i < 3; i++) expect(yield* moves()).toEqual(by(step))
    }
  })))

  it("goes on with what it reads of a list while a node stands still", () => open(Effect.gen(function*() {
    class Row extends Node.Service<Row>()("Row", { make: (row: Node.Reading<string>) => Effect.succeed({ row }) }) {}
    class List extends Node.Service<List>()("List", {
      make: ({ items }: { readonly items: Effect.Effect<readonly string[]> }) => Node.each("Rows", Row, items, row => row)
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        const items = yield* Node.state<readonly string[]>(["a"])
        yield* Node.box("Still", Node.timeScale(0), List.add("List", { items: items.get }))
        yield* Node.after(ticks(3), items.set(["b", "c"]))
        return { rows: Effect.flatMap(Node.all(Row), Effect.forEach(({ row }) => row)) }
      })
    }) {}
    const story = yield* Story.run(Browser.node(Page, h => h.div()))
    yield* story.tick(2)
    expect(yield* story.read(page => page.rows)).toEqual(["a"])
    yield* story.tick(3)
    expect(yield* story.read(page => page.rows)).toEqual(["b", "c"])
  })))
})
