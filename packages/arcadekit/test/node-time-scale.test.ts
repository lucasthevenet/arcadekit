/** Time that goes by faster, slower or not at all for a node and all below it. */
import { Clock, Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Mode, Node, Seat } from "arcadekit"
import { Ability } from "arcadekit/abilities"
import { Behavior } from "arcadekit/ai"
import { Animation } from "arcadekit/animation"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser, Canvas } from "arcadekit/browser"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Story } from "arcadekit/testing"
import { Timeline, Tween } from "arcadekit/timeline"
import { does, everywhere, quiet, through, ticks } from "./everywhere.ts"

const Pad = Input.actions("Pad", { A: Input.button(), B: Input.button(), C: Input.button() })
const PadKeys = Input.bind(Pad, { A: [Input.key("KeyA")], B: [Input.key("KeyB")], C: [Input.key("KeyC")] })
const third = 1 / 3

/** A scale for each tick of the match. The first one is also that before the first tick, and the last one stays. */
const speeds = (...all: readonly number[]) => Node.timeScale(Effect.map(Node.tick, tick => all[Math.max(1, Math.min(tick, all.length)) - 1]!))
/** How many ticks this one is. */
const step = Effect.map(Node.delta, seconds => +(seconds * 60).toFixed(9))
const rounded = (seconds: number) => +(seconds * 60).toFixed(9)
const counter = Effect.gen(function*() {
  const count = yield* Node.state(0)
  return { get: count.get, more: count.update(n => n + 1) }
})

/**
 * What a node says after each tick. Every checkpoint and every rollback has to give the same, also when the node came later
 * and a rollback makes it again.
 */
const see = <A>(make: Effect.Effect<Effect.Effect<A>, never, any>, script: number | readonly ReturnType<typeof does>[]) => {
  class Seen extends Node.Service<Seen>()("Seen", { make: Effect.map(make, now => ({ now })) as Effect.Effect<{ readonly now: Effect.Effect<A> }> }) {}
  class Late extends Node.Service<Late>()("Late", {
    make: Effect.gen(function*() {
      const all = yield* Node.group("All", Seen)
      yield* Node.after(ticks(2), all.spawn())
    })
  }) {}
  const game = Node.simulation(Seen, { input: [Pad], players: 1 }), inputs = typeof script === "number" ? quiet(script) : script
  everywhere(game, inputs)
  everywhere(Node.simulation(Late, { input: [Pad], players: 1 }), [...quiet(2), ...inputs])
  return through(game, Seen, inputs, seen => seen.now)
}
/** How often something has run after each tick. */
const runs = (count: number, make: (more: Effect.Effect<void>) => Effect.Effect<unknown, never, any>) => see(Effect.gen(function*() {
  const { get, more } = yield* counter
  yield* make(more)
  return get
}), count)
const refuses = (what: RegExp, make: Effect.Effect<unknown, never, any>) => {
  class Wrong extends Node.Service<Wrong>()("Wrong", { make: make as Effect.Effect<unknown> }) {}
  expect(() => through(Node.simulation(Wrong), Wrong, quiet(2), () => Effect.void)).toThrow(what)
}

describe("the time of a node", () => {
  it("makes the ticks of a process shorter or longer, and leaves out those that take none", () => {
    const seen = see(Effect.gen(function*() {
      const log = yield* Node.state<readonly number[]>([])
      yield* speeds(1, .5, 0, 0, 2, 1)
      yield* Node.process(Effect.flatMap(step, now => log.update(all => [...all, now])))
      return log.get
    }), 7)
    expect(seen.at(-1)).toEqual([1, .5, 2, 1, 1])
  })

  it("lets a timer wait for as long as its own time takes", () => {
    const after = (count: number, ...scale: readonly number[]) => (more: Effect.Effect<void>) =>
      Effect.andThen(speeds(...scale), Node.after(ticks(count), more))
    const due = (seen: readonly number[]) => seen.indexOf(1) + 1
    expect(due(runs(10, after(4, .5)))).toBe(8)
    expect(due(runs(10, after(4, 3)))).toBe(2)
    expect(due(runs(10, after(4, 1, 0, 0, 0, 1)))).toBe(7)
    expect(due(runs(30, after(10, third)))).toBe(30)
    expect(due(runs(10, after(4, 0)))).toBe(0)
  })

  it("does not drift", () => {
    const seconds = (scale: number, count: number) => {
      class Watch extends Node.Service<Watch>()("Watch", {
        make: Effect.gen(function*() {
          const { get, more } = yield* counter
          yield* Node.timeScale(Effect.succeed(scale))
          yield* Node.every("1 second", more)
          return { get }
        })
      }) {}
      return through(Node.simulation(Watch), Watch, quiet(count), watch => watch.get)
    }
    const slow = seconds(third, 1800)
    expect([slow[178], slow[179], slow[1798], slow[1799]]).toEqual([0, 1, 9, 10])
    const tenth = seconds(.1, 1200)
    expect([tenth[598], tenth[599], tenth[1198], tenth[1199]]).toEqual([0, 1, 1, 2])
  })

  it("repeats a timer once for each stretch, and keeps what is left over", () => {
    const every = (count: number, scale: number) => (more: Effect.Effect<void>) =>
      Effect.andThen(Node.timeScale(Effect.succeed(scale)), Node.every(ticks(count), more))
    // Time stands at 2, 4, 6 and so on, and a stretch ends at 3, 6, 9 and 12.
    expect(runs(6, every(3, 2))).toEqual([0, 1, 2, 2, 3, 4])
    // Two stretches end by 5, five by 10, seven by 15 and ten by 20.
    expect(runs(4, every(2, 5))).toEqual([2, 5, 7, 10])
    expect(runs(8, every(2, .5))).toEqual([0, 0, 0, 1, 1, 1, 1, 2])
    expect(runs(4, every(2, 0))).toEqual([0, 0, 0, 0])
  })

  it("lets a timer that runs several times in a tick stop, start over or end its node", () => {
    const one = (then: (timer: Node.Timer, count: Effect.Effect<number>) => Effect.Effect<unknown, never, any>) => see(Effect.gen(function*() {
      const { get, more } = yield* counter, low = yield* Node.state(1e9)
      yield* Node.timeScale(Effect.succeed(5))
      const timer: Node.Timer = yield* Node.every(ticks(2), Effect.gen(function*() {
        yield* more
        yield* Effect.flatMap(timer.left, left => low.update(low => Math.min(low, left)))
        yield* then(timer, get)
      }))
      return Effect.all([get, Effect.map(timer.left, rounded), Effect.map(low.get, low => low > 0)])
    }), 3)
    // The first one ends at 2, 4, 6 and so on, and the ticks at 5, 10 and 15.
    expect(one(() => Effect.void)).toEqual([[2, 1, true], [5, 2, true], [7, 1, true]])
    expect(one((timer, count) => Effect.flatMap(count, count => count === 4 ? timer.stop : Effect.void)))
      .toEqual([[2, 1, true], [4, 0, true], [4, 0, true]])
    expect(one(timer => timer.start())).toEqual([[1, 2, true], [2, 2, true], [3, 2, true]])

    class Fuse extends Node.Service<Fuse>()("Fuse", {
      make: ({ burnt }: { readonly burnt: Effect.Effect<void> }) => Effect.asVoid(Node.every(ticks(1), Effect.andThen(burnt, Node.free)))
    }) {}
    expect(runs(2, more => Effect.andThen(Node.timeScale(Effect.succeed(4)), Fuse.add("Fuse", { burnt: more })))).toEqual([1, 1])
  })

  it("multiplies with that of a node above, whichever came first", () => {
    class Inner extends Node.Service<Inner>()("Inner", {
      make: Effect.gen(function*() {
        const now = yield* Node.state(-1), { get, more } = yield* counter
        yield* speeds(.5, .5, 1, 4)
        yield* Node.after(ticks(1), more)
        yield* Node.process(Effect.flatMap(step, now.set))
        return Effect.all([now.get, get])
      })
    }) {}
    const outer = speeds(.5, 1, 1, .5, 0)
    // Half of a half, a half, all of one, and four halves. Then the outer one stops both.
    const seen = [[.25, 0], [.5, 0], [1, 1], [2, 1], [2, 1]]
    expect(see(Effect.andThen(outer, Inner.add("Inner")), 5)).toEqual(seen)
    expect(see(Effect.tap(Inner.add("Inner"), outer), 5)).toEqual(seen)
  })

  it("is that of what the node added before it said so", () => {
    class Bell extends Node.Service<Bell>()("Bell", {
      make: Effect.gen(function*() {
        const { get, more } = yield* counter
        yield* Node.every(ticks(1), more)
        return { get }
      })
    }) {}
    class Tower extends Node.Service<Tower>()("Tower", { make: Bell.add("Bell") }) {}
    expect(see(Effect.gen(function*() {
      const { get } = yield* Tower.add("Tower"), bells = yield* Node.group("Bells", Bell), first = yield* bells.spawn()
      yield* Node.timeScale(Effect.succeed(.5))
      return Effect.all([get, first.get])
    }), 4)).toEqual([[0, 0], [1, 1], [1, 1], [2, 2]])
  })

  it("leaves other nodes, the number of the tick and the clock alone", () => {
    class Runner extends Node.Service<Runner>()("Runner", {
      make: Effect.fnUntraced(function*({ scale }: { readonly scale: number }) {
        const { get, more } = yield* counter
        yield* Node.timeScale(Effect.succeed(scale))
        yield* Node.process(more)
        return { steps: get }
      })
    }) {}
    expect(see(Effect.gen(function*() {
      const still = yield* Runner.add("Still", { scale: 0 }), other = yield* Runner.add("Other", { scale: 1 })
      return Effect.all([still.steps, other.steps, Node.tick as Effect.Effect<number>, Effect.map(Clock.currentTimeMillis, ms => Math.round(ms * .06))])
    }), 3)).toEqual([[0, 1, 1, 1], [0, 2, 2, 2], [0, 3, 3, 3]])
  })

  it("still hears a press while it is stopped, in which no time goes by", () => {
    expect(see(Effect.gen(function*() {
      const heard = yield* Node.state(-1)
      yield* speeds(1, 0)
      yield* Node.connect(Input.pressed(Pad.A), () => Effect.flatMap(step, heard.set))
      return heard.get
    }), [does(), does(Pad.A)])).toEqual([-1, 0])
  })

  it("changes with the tick after the one that changed what it follows", () => {
    expect(see(Effect.gen(function*() {
      const slow = yield* Node.state(1), now = yield* Node.state(0), { get, more } = yield* counter
      yield* Node.timeScale(slow.get)
      yield* Node.every(ticks(1), more)
      yield* Node.connect(Input.pressed(Pad.A), () => slow.set(.5))
      yield* Node.connect(Input.pressed(Pad.B), () => slow.set(1))
      yield* Node.process(Effect.flatMap(step, now.set))
      return Effect.all([now.get, get])
    }), [does(), does(Pad.A), does(), does(Pad.B), does()])).toEqual([[1, 1], [1, 2], [.5, 2], [.5, 3], [1, 4]])
  })

  it("counts from the tick in which its node joins, below that of a node above", () => {
    /** Half the speed, how often it was asked for that, and how long a tick was when somebody rang. */
    const half = Effect.gen(function*() {
      const { get, more } = yield* counter, heard = yield* Node.state(-1), ring = yield* Node.signal<void>()
      yield* Node.connect(ring, () => Effect.flatMap(step, heard.set))
      return { scale: Node.timeScale(Effect.as(more, .5)), ring: ring.emit(), says: Effect.all([heard.get, get]) }
    })
    class Inner extends Node.Service<Inner>()("Inner", { make: Effect.tap(half, ({ scale }) => scale) }) {}
    class Outer extends Node.Service<Outer>()("Outer", {
      make: Effect.gen(function*() {
        const inner = yield* Inner.add("Inner"), { scale, ring, says } = yield* half
        yield* scale
        return { ring: Effect.andThen(ring, inner.ring), says: Effect.all([says, inner.says]) }
      })
    }) {}
    // It joins in the second tick, and is asked then and at the start of each one after it.
    expect(see(Effect.gen(function*() {
      const outers = yield* Node.group("Outers", Outer)
      yield* Node.after(ticks(2), Effect.flatMap(outers.spawn(), ({ ring }) => ring))
      return Effect.flatMap(outers.all, Effect.forEach(({ says }) => says))
    }), 3)).toEqual([[], [[[.5, 1], [.25, 1]]], [[[.5, 2], [.25, 2]]]])
  })

  it("is only that of the children when a box has it", () => {
    class Hand extends Node.Service<Hand>()("Hand", {
      make: Effect.gen(function*() {
        const { get, more } = yield* counter
        yield* Node.process(more)
        return { get }
      })
    }) {}
    expect(see(Effect.gen(function*() {
      const { get, more } = yield* counter
      const hand = yield* Node.box("World", Node.timeScale(Effect.succeed(0)), Effect.gen(function*() {
        // It is written in the box, and it is still of the node.
        yield* Node.every(ticks(1), more)
        return yield* Hand.add("Hand")
      }))
      return Effect.all([get, hand.get])
    }), 3)).toEqual([[1, 0], [2, 0], [3, 0]])
  })

  it("lasts as long as the mode that has it", () => {
    expect(see(Effect.gen(function*() {
      const own = yield* counter, inside = yield* counter
      const mood = yield* Mode.make<{ Dazed: void; Awake: void }>()("Mood", "Dazed", mood => {
        const body = Effect.andThen(Node.every(ticks(1), inside.more), Node.connect(Input.pressed(Pad.A), () => mood.go("Awake")))
        return { Dazed: Effect.andThen(Node.timeScale(Effect.succeed(.5)), body), Awake: body }
      })
      yield* Node.connect(Input.pressed(Pad.B), () => mood.go("Dazed"))
      yield* Node.every(ticks(1), own.more)
      return Effect.all([own.get, inside.get])
    }), [...quiet(4), does(Pad.A), ...quiet(2), does(Pad.B), ...quiet(2)]))
      .toEqual([[1, 0], [2, 1], [3, 1], [4, 2], [5, 2], [6, 3], [7, 4], [8, 4], [9, 4], [10, 5]])
  })

  it("stops for a hit until a tick of the match", () => {
    expect(see(Effect.gen(function*() {
      const until = yield* Node.state(0), { get, more } = yield* counter
      yield* Node.timeScale(Effect.gen(function*() { return (yield* Node.tick) <= (yield* until.get) ? 0 : 1 }))
      yield* Node.process(more)
      yield* Node.connect(Input.pressed(Pad.A), () => Effect.flatMap(Node.tick, now => until.set(now + 3)))
      return get
    }), [does(), does(Pad.A), ...quiet(5)])).toEqual([1, 2, 2, 2, 2, 3, 4])
  })

  it("refuses what no time can go by, and names the node", () => {
    for (const scale of [-1, NaN, Infinity]) refuses(new RegExp(`Wrong cannot have a time scale of ${scale}`), Node.timeScale(Effect.succeed(scale)))
    refuses(/Wrong has a time scale already/, Effect.andThen(speeds(1), speeds(.5)))
  })

  it("has no answer in make for how long a tick is, because make runs again", () => {
    class Child extends Node.Service<Child>()("Child", { make: Effect.map(step, step => ({ step })) }) {}
    refuses(/While a node is made/, Effect.andThen(speeds(1), Node.delta))
    refuses(/While a node is made/, Effect.andThen(speeds(1), Child.add("Child")))
    refuses(/Wrong\/Child asks for Node.delta while it is made/, Effect.andThen(Child.add("Child"), speeds(1)))
    expect(see(Effect.map(Child.add("Child"), ({ step }) => Effect.succeed(step)), 1)).toEqual([1])
  })
})

describe("what goes by the time of a node", () => {
  /** A film of seven ticks, which plays by itself and says all it does. */
  const film = (options: { readonly loop?: boolean } = {}) => Effect.gen(function*() {
    const log = yield* Node.state<readonly string[]>([]), say = (what: string) => log.update(all => [...all, what])
    const made = yield* Timeline.make({
      from: { x: 0 }, autoplay: true, ...options, play: Timeline.sequence(
        Timeline.call(say("a")), Timeline.to("x", 10, ticks(5)), Timeline.call(say("b")),
        Timeline.during(ticks(2), part => say(part.toFixed(2))), Timeline.call(say("c"))
      )
    })
    yield* Node.connect(made.finished, () => say("end"))
    return { ...made, log: log.get, now: Effect.all([Effect.map(made.at, rounded), Effect.map(made.values.x, x => +x.toFixed(9)), log.get]) }
  })

  it("runs what a timeline comes past, in the order of the film", () => {
    const play = (scale: number, count: number) => see(Effect.andThen(Node.timeScale(Effect.succeed(scale)), Effect.map(film(), it => it.now)), count)
    const half = play(.5, 15)
    expect(half.map(([at]) => at)).toEqual([.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7])
    expect(half.map(([, x]) => x)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 10, 10, 10, 10])
    expect([half[8]![2], half[9]![2]]).toEqual([["a"], ["a", "b"]])
    expect(half.at(-1)![2]).toEqual(["a", "b", "0.25", "0.50", "0.75", "1.00", "c", "end"])
    const fast = play(3, 4)
    expect(fast).toEqual([
      [3, 6, ["a"]], [6, 10, ["a", "b", "0.50"]],
      [7, 10, ["a", "b", "0.50", "1.00", "c", "end"]], [7, 10, ["a", "b", "0.50", "1.00", "c", "end"]]
    ])
    expect(play(10, 2).at(-1)).toEqual([7, 10, ["a", "b", "0.50", "1.00", "c", "end"]])
    const slow = play(third, 22).map(([, , log]) => log)
    expect(slow.map(log => log.includes("b")).indexOf(true)).toBe(14)
    expect(slow.map(log => log.includes("c")).indexOf(true)).toBe(20)
    expect(slow.at(-1)!.slice(-3)).toEqual(["1.00", "c", "end"])
    expect(play(0, 3).at(-1)).toEqual([0, 0, ["a"]])
  })

  it("lets a loop come past its end in a tick, once for each round", () => {
    const lamp = (scale: number, count: number) => see(Effect.gen(function*() {
      const log = yield* Node.state(""), say = (what: string) => log.update(all => all + what)
      yield* Node.timeScale(Effect.succeed(scale))
      const { at } = yield* Timeline.make({
        autoplay: true, loop: true, play: Timeline.sequence(Timeline.call(say("[")), Timeline.wait(ticks(3)), Timeline.call(say("]")))
      })
      return Effect.all([Effect.map(at, rounded), log.get])
    }), count)
    expect(lamp(2, 6)).toEqual([[2, "["], [1, "[]["], [0, "[][]["], [2, "[][]["], [1, "[][][]["], [0, "[][][][]["]])
    expect(lamp(.5, 7).slice(4)).toEqual([[2.5, "["], [0, "[]["], [.5, "[]["]])
    expect(lamp(7, 2)).toEqual([[1, "[][]["], [2, "[][][][]["]])
  })

  it("plays in one tick what a timeline plays in several at full speed", () => {
    const { call, during, sequence, wait } = Timeline
    type Say = (what: string) => Effect.Effect<void>
    /** What it said by the end of each tick, where it is and whether it goes on. */
    const said = (scale: number, count: number, play: (say: Say, film: Timeline.Timeline, lines: Effect.Effect<number>) => Timeline.Part, loop = false) => see(Effect.gen(function*() {
      const log = yield* Node.state<readonly string[]>([]), say: Say = what => log.update(all => [...all, what])
      yield* Node.timeScale(Effect.succeed(scale))
      const film: Timeline.Timeline = yield* Timeline.make({ autoplay: true, loop, play: play(say, {
        pause: Effect.suspend(() => film.pause), play: Effect.suspend(() => film.play), seek: to => Effect.suspend(() => film.seek(to)),
        skip: Effect.suspend(() => film.skip), at: Effect.suspend(() => film.at)
      } as Timeline.Timeline, Effect.map(log.get, log => log.length)) })
      yield* Node.connect(film.finished, () => say("end"))
      yield* Node.connect(Input.pressed(Pad.A), () => film.resume)
      return Effect.all([log.get, Effect.map(film.at, rounded), film.playing])
    }), Array.from({ length: count }, (_, i) => i === 3 ? does(Pad.A) : does()))

    // It stands at the pause until the press, and goes on with the tick after that.
    expect(said(3, 5, (say, film) => sequence(
      wait(ticks(4)), call(Effect.andThen(say("pause"), film.pause)), wait(ticks(1)), call(say("next")), wait(ticks(1))
    ))).toEqual([[[], 3, true], [["pause"], 4, false], [["pause"], 4, false], [["pause"], 4, true], [["pause", "next", "end"], 6, false]])
    // What sends it elsewhere ends its tick.
    expect(said(5, 2, (say, film) => sequence(
      call(say("a")), wait(ticks(1)), call(Effect.andThen(say("b"), film.play)), wait(ticks(1)), call(say("c"))
    ))).toEqual([[["a", "b", "a"], 0, true], [["a", "b", "a", "b", "a"], 0, true]])
    expect(said(5, 2, (say, film) => sequence(
      wait(ticks(1)), call(Effect.andThen(say("a"), film.seek(ticks(3)))), wait(ticks(1)), call(say("b")), wait(ticks(2)), call(say("c"))
    ))).toEqual([[["a"], 3, true], [["a", "c", "end"], 4, false]])
    expect(said(5, 1, (say, film) => sequence(
      wait(ticks(1)), call(Effect.andThen(say("a"), film.skip)), wait(ticks(1)), call(say("b")), wait(ticks(1))
    ))).toEqual([[["a", "end"], 3, false]])
    // A stretch runs once for each tick it takes, and each of them finds the timeline where it is by then.
    const where = (say: Say, film: Timeline.Timeline) => during(ticks(4), part => Effect.flatMap(film.at, at => say(`${part} at ${rounded(at)}`)))
    expect(said(3, 2, where).map(([log]) => log)).toEqual([
      ["0.25 at 1", "0.5 at 2", "0.75 at 3"], ["0.25 at 1", "0.5 at 2", "0.75 at 3", "1 at 4", "end"]
    ])
    expect(said(2.5, 2, (say, film) => sequence(where(say, film), call(say("over")))).at(-1)![0])
      .toEqual(["0.25 at 1", "0.5 at 2", "0.625 at 2.5", "0.875 at 3.5", "1 at 4", "over", "end"])
    // A round takes three ticks. The last one is stopped by a call in it.
    const round = (say: Say) => sequence(call(say("[")), during(ticks(3), part => say(part.toFixed(1))), call(say("]")))
    const one = ["[", "0.3", "0.7", "1.0", "]"]
    expect(said(3, 2, round, true).map(([log]) => log)).toEqual([[...one, "["], [...one, ...one, "["]])
    expect(said(7, 1, round, true)).toEqual([[[...one, ...one, "[", "0.3"], 1, true]])
    expect(said(5, 1, (say, film, lines) => sequence(
      wait(ticks(1)), call(Effect.andThen(say("tick"), Effect.flatMap(lines, count => count === 2 ? film.pause : Effect.void)))
    ), true)).toEqual([[["tick", "tick"], 1, false]])
  })

  it("ends a timeline in the middle of a tick with its node", () => {
    class Fuse extends Node.Service<Fuse>()("Fuse", {
      make: ({ burnt }: { readonly burnt: Effect.Effect<void> }) => Effect.asVoid(Timeline.make({
        autoplay: true, loop: true, play: Timeline.sequence(Timeline.wait(ticks(1)), Timeline.call(burnt), Timeline.call(Node.free))
      }))
    }) {}
    expect(runs(2, more => Effect.andThen(Node.timeScale(Effect.succeed(4)), Fuse.add("Fuse", { burnt: more })))).toEqual([1, 1])
  })

  it("pauses, seeks and skips a timeline at a part of a tick", () => {
    const seen = see(Effect.gen(function*() {
      yield* Node.timeScale(Effect.succeed(.5))
      const it = yield* film()
      yield* Node.connect(Input.pressed(Pad.A), () => Effect.flatMap(it.playing, on => on ? it.pause : it.resume))
      yield* Node.connect(Input.pressed(Pad.B), () => it.seek(ticks(5)))
      yield* Node.connect(Input.pressed(Pad.C), () => it.skip)
      return it.now
    }), [...quiet(3), does(Pad.A), does(), does(Pad.A), does(), does(Pad.B), ...quiet(2), does(Pad.C), does()])
    expect(seen.map(([at]) => at)).toEqual([.5, 1, 1.5, 1.5, 1.5, 1.5, 2, 5, 5.5, 6, 7, 7])
    // Where it was sent the calls stay silent, and none of them asks to run when it is skipped.
    expect(seen.at(-1)![2]).toEqual(["a", "0.25", "0.50", "end"])
    // One that was sent to its end is over with the next tick, and says nothing on its way.
    const sought = see(Effect.gen(function*() {
      yield* Node.timeScale(Effect.succeed(3))
      const it = yield* film()
      yield* Node.connect(Input.pressed(Pad.A), () => it.seek("1 hour"))
      return it.now
    }), [does(Pad.A), ...quiet(2)])
    expect(sought.map(([at, , log]) => [at, log])).toEqual([[7, ["a"]], [7, ["a", "end"]], [7, ["a", "end"]]])
  })

  it("lets a tween arrive once, also between two ticks", () => {
    const glide = (count: number, ...scale: readonly number[]) => see(Effect.gen(function*() {
      const { get, more } = yield* counter, x = yield* Tween.make(0)
      yield* speeds(...scale)
      yield* Node.connect(x.arrived, () => more)
      yield* Node.connect(Input.pressed(Pad.A), () => x.to(8, ticks(4)))
      yield* Node.connect(Input.pressed(Pad.B), () => x.to(0, ticks(2)))
      return Effect.all([Effect.map(x.get, x => +x.toFixed(9)), get])
    }), [does(Pad.A), ...quiet(count - 1)])
    expect(glide(10, .5)).toEqual([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0], [6, 0], [7, 0], [8, 1], [8, 1]])
    expect(glide(5, 3)).toEqual([[0, 0], [6, 0], [8, 1], [8, 1], [8, 1]])
    expect(glide(7, 1, 1, 0, 0, 2)).toEqual([[0, 0], [2, 0], [2, 0], [2, 0], [6, 0], [8, 1], [8, 1]])
    const slow = glide(14, third)
    expect(slow.map(([, arrivals]) => arrivals)).toEqual([...Array(12).fill(0), 1, 1])
  })

  it("cools an ability down and brings its charges back", () => {
    const seen = (scale: number, count: number) => see(Effect.gen(function*() {
      yield* Node.timeScale(Effect.succeed(scale))
      const kit = yield* Ability.make<{ Slam: void; Hop: void }>()("Kit", {}, () => ({
        Slam: { cooldown: ticks(4), cast: Timeline.call(Effect.void) },
        Hop: { charges: { max: 2, every: ticks(3) }, cast: Timeline.call(Effect.void) }
      }))
      yield* Node.connect(Input.pressed(Pad.A), () => Effect.orDie(kit.cast("Slam")))
      yield* Node.connect(Input.pressed(Pad.A), () => Effect.orDie(Effect.andThen(kit.cast("Hop"), kit.cast("Hop"))))
      return Effect.all([
        Effect.map(kit.refusal("Slam"), no => no?._tag === "Cooldown" ? rounded(no.left) : 0),
        Effect.map(kit.charges("Hop"), ({ count }) => count),
        Effect.map(kit.charges("Hop"), ({ next = 0 }) => rounded(next))
      ])
    }), [does(Pad.A), ...quiet(count - 1)])
    expect(seen(.5, 9)).toEqual([
      [4, 0, 3], [3.5, 0, 2.5], [3, 0, 2], [2.5, 0, 1.5], [2, 0, 1], [1.5, 0, .5], [1, 1, 3], [.5, 1, 2.5], [0, 1, 2]
    ])
    expect(seen(2, 4)).toEqual([[4, 0, 3], [2, 0, 1], [0, 1, 2], [0, 2, 0]])
    expect(seen(0, 3)).toEqual([[4, 0, 3], [4, 0, 3], [4, 0, 3]])
  })

  it("casts an ability for as long as its own time takes", () => {
    expect(see(Effect.gen(function*() {
      yield* Node.timeScale(Effect.succeed(.5))
      const { get, more } = yield* counter
      const kit = yield* Ability.make<{ Slam: void }>()("Kit", {}, () => ({
        Slam: { cast: Timeline.sequence(Timeline.wait(ticks(2)), Timeline.call(more)) }
      }))
      yield* Node.connect(Input.pressed(Pad.A), () => Effect.orDie(kit.cast("Slam")))
      return Effect.all([get, Effect.map(kit.casting, casting => casting ? rounded(casting.at) : -1)])
    }), [does(Pad.A), ...quiet(5)])).toEqual([[0, 0], [0, .5], [0, 1], [0, 1.5], [1, -1], [1, -1]])
  })

  it("lets a task of a behavior tree run on", () => {
    const mind = (scale: number, count: number) => see(Effect.gen(function*() {
      yield* Node.timeScale(Effect.succeed(scale))
      const { get, more } = yield* counter
      const mind = yield* Behavior.make(Behavior.sequence(Behavior.wait("Look", ticks(3)), Behavior.action("Go", more)))
      return Effect.all([get, Effect.map(mind.elapsed, rounded)])
    }), count)
    // The first visit begins to wait, and the first one that finds the time over goes on.
    expect(mind(1, 4)).toEqual([[0, 1], [0, 2], [0, 3], [1, 0]])
    expect(mind(.5, 7)).toEqual([[0, .5], [0, 1], [0, 1.5], [0, 2], [0, 2.5], [0, 3], [1, 0]])
    expect(mind(2, 3)).toEqual([[0, 2], [0, 4], [1, 0]])
  })

  const Knight = Animation.sprites({
    sheet: Animation.sheet({ width: 8, height: 8, columns: 4, rows: 1 }), initial: "Idle", clips: {
      Idle: { frames: [0, 1], ticks: 4 },
      Hit: { frames: [2, 3], ticks: 3, blend: 4, markers: { Land: 4 }, next: "Idle" }
    }
  })
  it("plays an animation, with how it fades in, its markers and its end", () => {
    const strike = (count: number, ...scale: readonly number[]) => see(Effect.gen(function*() {
      const lands = yield* counter, ends = yield* counter
      yield* speeds(...scale)
      const body = yield* Animation.add("Body", Knight)
      yield* Node.connect(Input.pressed(Pad.A), () => body.play("Hit"))
      yield* Node.connect(body.markers.Land, () => lands.more)
      yield* Node.connect(body.ended, () => ends.more)
      return Effect.all([
        Effect.map(body.pose, ([now]) => [now!.name, rounded(now!.time), now!.weight] as const), lands.get, ends.get
      ])
    }), [does(Pad.A), ...quiet(count - 1)])
    const half = strike(13, .5)
    expect(half[0]).toEqual([["Hit", .5, .125], 0, 0])
    expect(half[6]).toEqual([["Hit", 3.5, .875], 0, 0])
    expect(half[7]).toEqual([["Hit", 4, 1], 1, 0])
    expect(half[10]).toEqual([["Hit", 5.5, 1], 1, 0])
    expect(half.slice(11).map(([, ...rest]) => rest)).toEqual([[1, 1], [1, 1]])
    expect(half[12]![0]).toEqual(["Idle", .5, 1])
    expect(strike(3, 3)).toEqual([[["Hit", 3, .75], 0, 0], [["Idle", 0, 1], 1, 1], [["Idle", 3, 1], 1, 1]])
    expect(strike(3, 1, 0)).toEqual(Array(3).fill([["Hit", 1, .25], 0, 0]))
  })

  it("plays in one tick what an animation plays in several at full speed", () => {
    const Steps = Animation.model({ initial: "Left", clips: {
      Left: { ticks: 2, markers: { Tip: 1 }, next: "Right" }, Right: { ticks: 2, markers: { Tap: 2 }, next: "Left" }, Rest: { ticks: 9 }
    } })
    const walk = (scale: number, count: number, options: {
      readonly speed?: (clip: string) => number
      readonly tap?: (body: Animation.Player<"Left" | "Right" | "Rest", "Tip" | "Tap", Animation.Layer<"Left" | "Right" | "Rest">>) => Effect.Effect<void>
    } = {}) => see(Effect.gen(function*() {
      const log = yield* Node.state<readonly string[]>([]), say = (what: string) => log.update(all => [...all, what])
      yield* Node.timeScale(Effect.succeed(scale))
      const body = yield* Animation.add("Body", Steps, { speed: options.speed ?? (() => 1) })
      yield* Node.connect(body.markers.Tip, () => say("tip"))
      yield* Node.connect(body.markers.Tap, () => Effect.andThen(say("tap"), options.tap?.(body) ?? Effect.void))
      yield* Node.connect(body.ended, clip => say(`end ${clip}`))
      return Effect.all([log.get, Effect.map(body.pose, ([now]) => `${now!.name} ${rounded(now!.time)}`)])
    }), count)
    const left = ["tip", "end Left"], right = ["tap", "end Right"]
    expect(walk(3, 2)).toEqual([[left, "Right 1"], [[...left, ...right, ...left], "Right 0"]])
    expect(walk(9, 1)).toEqual([[[...left, ...right, ...left, ...right, "tip"], "Left 1"]])
    // Each clip goes at the speed of its own: two ticks for the left one, and one for the right one.
    expect(walk(3, 1, { speed: clip => clip === "Right" ? 2 : 1 })).toEqual([[[...left, ...right], "Left 0"]])
    // What a marker starts goes on in the same tick.
    expect(walk(6, 1, { tap: body => body.play("Rest") })).toEqual([[[...left, ...right], "Rest 2"]])
  })

  it("ends an animation in the middle of a tick with its node", () => {
    const Tick = Animation.model({ initial: "Tick", clips: { Tick: { ticks: 1, markers: { Now: 1 } } } })
    class Fuse extends Node.Service<Fuse>()("Fuse", {
      make: ({ burnt, asked }: { readonly burnt: Effect.Effect<void>; readonly asked: Effect.Effect<void> }) => Effect.gen(function*() {
        const { markers } = yield* Animation.add("Body", Tick, { speed: () => Effect.as(asked, 1) })
        yield* Node.connect(markers.Now, () => Effect.andThen(burnt, Node.free))
      })
    }) {}
    expect(see(Effect.gen(function*() {
      const burnt = yield* counter, asked = yield* counter
      yield* Node.timeScale(Effect.succeed(4))
      yield* Fuse.add("Fuse", { burnt: burnt.more, asked: asked.more })
      return Effect.all([burnt.get, asked.get])
    }), 2)).toEqual([[1, 1], [1, 1]])
  })

  it("tells the systems of a world how long a tick is", () => {
    const Clock = Component.struct("Clock", { time: Field.f64(), turns: Field.f64() }), clocks = Query.make({ write: { clock: Clock } })
    const Hand = Prefab.make("Hand", { clock: Clock })
    const Turn = System.define("Turn", { phase: Phase.motion, query: clocks }).make(({ rows, dt }) => {
      rows.forEach(({ clock }) => {
        clock.time += dt
        clock.turns += 1
      })
    })
    const Clocks = World.define({ components: [Clock], systems: [Turn] })
    expect(see(Effect.gen(function*() {
      yield* speeds(1, .5, 0, 3)
      const { view } = yield* World.add("Clocks", Clocks, world => void world.spawn(Hand, { clock: { time: 0, turns: 0 } }))
      return Effect.map(view, world => world.rows(clocks).map(({ clock }) => [rounded(clock.time), clock.turns]))
    }), 4)).toEqual([[[1, 1]], [[1.5, 2]], [[1.5, 2]], [[4.5, 3]]])
  })

  it("runs a system every so many ticks of its own time, and at most once in one of the match", () => {
    const Clock = Component.struct("Clock", { all: Field.f64(), some: Field.f64(), last: Field.f64(), when: Field.f64() })
    const clocks = Query.make({ write: { clock: Clock } }), Hand = Prefab.make("Hand", { clock: Clock })
    const spec = { phase: Phase.motion, query: clocks } as const
    const All = System.define("All", spec).make(({ rows }) => { rows.forEach(({ clock }) => { clock.all += 1 }) })
    const Some = System.define("Some", spec).make(({ rows, tick }) => {
      rows.forEach(({ clock }) => {
        clock.some += 1
        clock.last = tick
      })
    })
    const When = System.define("When", spec).make(({ rows }) => { rows.forEach(({ clock }) => { clock.when += 1 }) })
    const beats = (count: number, every: number, ...scale: readonly number[]) => {
      const Clocks = World.define({ components: [Clock], systems: System.group(
        All, System.every(every)(Some), System.when(({ tick }) => tick % 2 === 0)(When)
      ) })
      return see(Effect.gen(function*() {
        yield* speeds(...scale)
        const { view } = yield* World.add("Clocks", Clocks, world => void world.spawn(Hand, { clock: { all: 0, some: 0, last: 0, when: 0 } }))
        return Effect.map(view, world => world.rows(clocks).map(({ clock }) => [clock.all, clock.some, clock.last, clock.when])[0]!)
      }), count)
    }
    const often = (seen: readonly (readonly (number | undefined)[])[]) => seen.map(([, some]) => some)
    expect(often(beats(9, 4, 1))).toEqual([0, 0, 0, 1, 1, 1, 1, 2, 2])
    // Four ticks take eight, and what has no interval runs in each of them, as does what asks for the number of the tick.
    expect(often(beats(9, 2, .5))).toEqual([0, 0, 0, 1, 1, 1, 1, 2, 2])
    expect(beats(9, 2, .5).at(-1)).toEqual([9, 2, 8, 4])
    // Time stands at 3, 6, 9, 12 and 15, and an interval ends at 4, 8 and 12.
    expect(often(beats(5, 4, 3))).toEqual([0, 1, 2, 3, 3])
    // Two of them end by 5, five by 10 and seven by 15.
    expect(often(beats(3, 2, 5))).toEqual([1, 2, 3])
    // It stands still at 2, where one has ended already.
    expect(often(beats(6, 2, 1, 1, 0, 0, 1))).toEqual([0, 1, 1, 1, 1, 2])
  })
})

describe("the time of a node of a page", () => {
  it("stops for its processes, and not for its presses, its lists and its sounds", async () => {
    const heard: string[] = []
    class Row extends Node.Service<Row>()("Row", { make: (row: Node.Reading<string>) => Effect.succeed({ row }) }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        const rows = yield* Node.state<readonly string[]>([]), steps = yield* counter, turns = yield* counter
        yield* speeds(1, 1, 0)
        yield* Node.process(steps.more)
        yield* Node.every(ticks(1), turns.more)
        yield* Node.each("Rows", Row, rows.get, row => row)
        yield* Node.connect(Seat.anyone.pressed(Pad.A), () => rows.update(all => [...all, "one"]))
        yield* Audio.Sound.add("Hum", { clip: Asset.sound("/hum.ogg"), loop: true, playing: Effect.map(rows.get, rows => rows.length > 0) })
        return { now: Effect.all([steps.get, turns.get, Effect.map(Node.all(Row), rows => rows.length)]) }
      })
    }) {}
    await Effect.runPromise(Effect.gen(function*() {
      const story = yield* Story.run(Browser.node(Page, h => h.div())), now = story.read(page => page.now)
      yield* story.tick(4)
      expect(yield* now).toEqual([2, 2, 0])
      expect(heard).toEqual([])
      yield* story.press(0, Pad.A)
      yield* story.tick(3)
      expect(yield* now).toEqual([2, 2, 1])
      expect(heard).toEqual(["Start"])
    }).pipe(Effect.scoped, Effect.provide([Input.layer(PadKeys), Audio.silent({ trace: event => void heard.push(event._tag) })])))
  })

  it("draws what moves on its way between two ticks, also at its end, and holds it still while that stops", () => {
    const drawn: number[][] = []
    const page = (scale: Effect.Effect<void, never, any>) => Effect.gen(function*() {
      class Page extends Node.Service<Page>()("Page", {
        make: Effect.gen(function*() {
          yield* scale as Effect.Effect<void>
          const film = yield* Timeline.make({ from: { x: 0 }, autoplay: true, play: Timeline.to("x", 40, ticks(4)) }), fade = yield* Tween.make(0)
          yield* Node.connect(Seat.anyone.pressed(Pad.A), () => fade.to(40, ticks(4)))
          yield* Canvas.paint(() => Effect.map(Effect.all([film.values.x, fade.get]), both => (drawn.push(both), null)))
        })
      }) {}
      const view = Browser.surface(Page, { size: [10, 10] }), story = yield* Story.run(view)
      yield* story.hold(0, Pad.A, true)
      const paint = () => {
        drawn.length = 0
        for (const alpha of [0, .5, 1]) story.paint(view, { alpha })
        return [0, 1].map(which => drawn.map(both => +both[which]!.toFixed(6)))
      }
      return Effect.andThen(story.tick(), Effect.sync(paint))
    })
    return Effect.runPromise(Effect.gen(function*() {
      const slow = yield* page(speeds(.5, .5, 0, 0, .5))
      // The press comes in the first tick, and the tween goes from the second one on.
      expect(yield* slow).toEqual([[0, 2.5, 5], [0, 0, 0]])
      expect(yield* slow).toEqual([[5, 7.5, 10], [0, 2.5, 5]])
      expect(yield* slow).toEqual([[10, 10, 10], [5, 5, 5]])
      expect(yield* slow).toEqual([[10, 10, 10], [5, 5, 5]])
      expect(yield* slow).toEqual([[10, 12.5, 15], [5, 7.5, 10]])
      const fast = yield* page(speeds(3))
      expect(yield* fast).toEqual([[0, 15, 30], [0, 0, 0]])
      expect(yield* fast).toEqual([[30, 40, 40], [0, 15, 30]])
      expect(yield* fast).toEqual([[40, 40, 40], [30, 40, 40]])
      expect(yield* fast).toEqual([[40, 40, 40], [40, 40, 40]])
    }).pipe(Effect.scoped, Effect.provide([Input.layer(PadKeys), Canvas.layer])))
  })

  it("holds the pose of an animation while that stops, and draws all of a tick that takes longer", () => {
    const Walk = Animation.model({ initial: "Walk", clips: { Walk: { ticks: 60 } } }), drawn: number[] = []
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        yield* speeds(1, .5, 0, 3)
        const { pose } = yield* Animation.add("Body", Walk)
        yield* Canvas.paint(() => Effect.map(Node.between(pose, Animation.mix), ([now]) => (drawn.push(rounded(now!.time)), null)))
      })
    }) {}
    const view = Browser.surface(Page, { size: [10, 10] })
    return Effect.runPromise(Effect.gen(function*() {
      const story = yield* Story.run(view)
      const paint = Effect.andThen(story.tick(), Effect.sync(() => {
        drawn.length = 0
        for (const alpha of [0, .5, 1]) story.paint(view, { alpha })
        return [...drawn]
      }))
      expect(yield* paint).toEqual([0, .5, 1])
      expect(yield* paint).toEqual([1, 1.25, 1.5])
      expect(yield* paint).toEqual([1.5, 1.5, 1.5])
      expect(yield* paint).toEqual([1.5, 3, 4.5])
    }).pipe(Effect.scoped, Effect.provide([Input.layer(PadKeys), Canvas.layer])))
  })
})
