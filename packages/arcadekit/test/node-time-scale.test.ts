/** Time that goes by faster, slower or not at all for a node and all below it. */
import { Clock, Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Mode, Node, Seat } from "arcadekit"
import { Audio } from "arcadekit/audio"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { does, everywhere, quiet, through, ticks } from "./everywhere.ts"

const Pad = Input.actions("Pad", { A: Input.button(), B: Input.button() })
const PadKeys = Input.bind(Pad, { A: [Input.key("KeyA")], B: [Input.key("KeyB")] })
const third = 1 / 3

/** A scale for each tick of the match. The last one stays. */
const speeds = (...all: readonly number[]) => Node.timeScale(Effect.map(Node.tick, tick => all[Math.min(tick, all.length) - 1]!))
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
})
