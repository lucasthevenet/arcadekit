/**
 * What passes of time for a node: at which ticks something happens below a time scale, when a change of it counts, and
 * that a match with one is the same after a rollback and from every checkpoint. The scales are fractions, so the ticks
 * that are expected can be worked out without the clock that is tested.
 */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Mode, Node, Player } from "arcadekit"
import { Ability } from "arcadekit/abilities"
import { Behavior } from "arcadekit/ai"
import { Animation } from "arcadekit/animation"
import { Browser, Canvas } from "arcadekit/browser"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Inspect } from "arcadekit/inspect"
import { Story } from "arcadekit/testing"
import { Timeline, Tween } from "arcadekit/timeline"
import { does, everywhere, quiet, they, through, ticks } from "./everywhere.ts"

const Pad = Input.actions("Pad", { A: Input.button(), B: Input.button(), C: Input.button() })
class Note extends Message.player("Pad.Note", {}) {}

type Making<A = unknown> = Effect.Effect<A, never, any>
/** A game whose root is made like this. */
const game = <A>(make: Making<A>) => {
  const Root = Node.Service<{ readonly Root: true }>()("Root", { make: make as Effect.Effect<A, never, Node.Making> })
  return { game: Node.simulation(Root, { input: [Pad], accepts: [Note], players: 2 }), Service: undefined as A }
}
type Inputs = Parameters<typeof everywhere>[1]
/** What the root of a game offers after each of these ticks. */
const seen = <A, B>(of: ReturnType<typeof game<A>>, inputs: Inputs, what: (root: A) => Effect.Effect<B>) => through(of.game, of, inputs, what)
/** A list of what happened, each with its tick. */
const diary = Effect.map(Node.state<readonly string[]>([]), all => ({
  all: all.get, add: (what: string) => Effect.flatMap(Node.tick, tick => all.update(all => [...all, `${tick} ${what}`]))
}))
/** The diary of a game after these ticks. Every such game is also played from each of its checkpoints and after each rollback. */
const written = (of: ReturnType<typeof game<{ readonly all: Effect.Effect<readonly string[]> }>>, inputs: Inputs) => {
  everywhere(of.game, inputs)
  return seen(of, inputs, root => root.all).at(-1)!
}
/** Do this when a button is pressed. */
const on = (button: keyof typeof Pad, act: Effect.Effect<unknown, never, any>) =>
  Node.connect(Player.anyone.pressed(Pad[button] as typeof Pad.A), () => act) as Making<void>
const range = (count: number) => Array.from({ length: count }, (_, at) => at + 1)

const scales = [[0, 1], [1, 10], [1, 2], [1, 3], [1, 1], [3, 1]] as const

describe("below a time scale", () => {
  it.each(scales)("timers, processes and seconds go at %i / %i", (over, under) => {
    class Below extends Node.Service<Below>()("Below", {
      make: Effect.gen(function*() {
        const { all, add } = yield* diary, seconds = yield* Node.state(0), runs = yield* Node.state(0)
        yield* Node.every(ticks(2), add("beat"))
        yield* Node.after(ticks(3), add("once"))
        yield* Node.process(Effect.gen(function*() {
          const delta = yield* Node.delta
          yield* seconds.update(now => now + delta)
          yield* runs.update(now => now + 1)
        }))
        return { all, seconds: seconds.get, runs: runs.get }
      })
    }) {}
    const scaled = game(Effect.gen(function*() {
      const below = yield* Below.add("Below")
      yield* Node.timeScale(over / under)
      return below
    }))
    // What has passed after a tick is `tick * over / under` ticks.
    const beats = (tick: number) => Math.floor(tick * over / (2 * under))
    expect(written(scaled, quiet(40))).toEqual(range(40).flatMap(tick => [
      ...Array.from({ length: beats(tick) - beats(tick - 1) }, () => `${tick} beat`),
      ...(tick * over >= 3 * under && (tick - 1) * over < 3 * under ? [`${tick} once`] : [])
    ]))
    const [seconds, runs] = seen(scaled, quiet(40), root => Effect.all([root.seconds, root.runs])).at(-1)!
    expect(seconds).toBeCloseTo(40 * over / under / 60, 9)
    expect(runs).toBe(over === 0 ? 0 : 40)
  })

  it("goes on from where it was when the scale changes halfway", () => {
    const changed = (from: number, to: number) => written(game(Effect.gen(function*() {
      const { all, add } = yield* diary, scale = yield* Node.timeScale(from)
      yield* Node.after(ticks(10), add("once"))
      yield* Node.every(ticks(4), add("beat"))
      yield* on("A", scale.set(to))
      return { all }
    })), [...quiet(4), does(Pad.A), ...quiet(20)])
    // Five ticks have passed. The other five take ten.
    expect(changed(1, 0.5)).toEqual(["4 beat", "11 beat", "15 once", "19 beat"])
    // Two and a half have passed after tick 5, and then three in each one.
    expect(changed(0.5, 3).slice(0, 5)).toEqual(["6 beat", "7 beat", "8 once", "9 beat", "10 beat"])
    expect(changed(1, 0)).toEqual(["4 beat"])
    expect(changed(0, 1).slice(0, 3)).toEqual(["9 beat", "13 beat", "15 once"])
  })

  it("does not matter where in `make` it is declared, and is not that of what is beside the node", () => {
    class Leaf extends Node.Service<Leaf>()("Leaf", {
      make: Effect.gen(function*() {
        const { all, add } = yield* diary
        yield* Node.every(ticks(4), add("beat"))
        return { all }
      })
    }) {}
    class Slow extends Node.Service<Slow>()("Slow", {
      make: Effect.gen(function*() {
        const before = yield* Leaf.add("Before")
        yield* Node.timeScale(0.5)
        const after = yield* Leaf.add("After")
        return { before, after }
      })
    }) {}
    const both = game(Effect.gen(function*() {
      const slow = yield* Slow.add("Slow"), beside = yield* Leaf.add("Beside")
      return { all: Effect.map(Effect.all([slow.before.all, slow.after.all, beside.all]), all => all.map(one => one.join())) }
    }))
    expect(written(both, quiet(17))).toEqual(["8 beat,16 beat", "8 beat,16 beat", "4 beat,8 beat,12 beat,16 beat"])
  })

  it("multiplies the causes of a node and those of all nodes above", () => {
    class Inner extends Node.Service<Inner>()("Inner", {
      make: Effect.gen(function*() {
        const stop = yield* Node.timeScale(2), spell = yield* Node.timeScale(0.25), { all, add } = yield* diary
        yield* Node.every(ticks(2), add("beat"))
        yield* on("A", stop.hold(0, ticks(6)))
        yield* on("B", spell.set(0.5))
        return { all, scales: Effect.all([stop.get, spell.get]) }
      })
    }) {}
    const nested = game(Effect.gen(function*() {
      const inner = yield* Inner.add("Inner"), world = yield* Node.timeScale(2)
      yield* on("C", world.set(1 / 3))
      return inner
    }))
    // Four times as fast and a quarter as fast is as usual. The stop does not end the spell, and the spell does not end the stop.
    const inputs = [...quiet(4), does(Pad.A), does(Pad.B), ...quiet(9), does(Pad.C), ...quiet(12)]
    // The world counts the stop, at double speed, so it is for 6, 7 and 8. Then it goes on from tick 5 at double speed.
    expect(written(nested, inputs)).toEqual([
      "2 beat", "4 beat", "9 beat", "10 beat", "11 beat", "12 beat", "13 beat", "14 beat", "15 beat", "16 beat",
      // It has gone 21 when the world slows down, and goes a third in each tick after that.
      "19 beat", "25 beat"
    ])
    expect(seen(nested, inputs, root => root.scales)[4]).toEqual([0, 0.25])
    expect(seen(nested, inputs, root => root.scales)[8]).toEqual([2, 0.5])
  })

  it("is of what a mode declares, and of what is in a box", () => {
    class Leaf extends Node.Service<Leaf>()("Leaf", {
      make: Effect.gen(function*() {
        const { all, add } = yield* diary
        yield* Node.every(ticks(2), add("leaf"))
        return { all }
      })
    }) {}
    const cast = game(Effect.gen(function*() {
      const { all, add } = yield* diary
      yield* Node.every(ticks(4), add("node"))
      const spell = yield* Mode.make<{ Rest: void; Cast: void }>()("Spell", "Rest", () => ({
        Rest: Effect.void,
        Cast: Effect.andThen(Node.timeScale(2), Node.every(ticks(4), add("cast")))
      }))
      yield* on("A", spell.go("Cast"))
      const leaf = yield* Node.box("Box", Node.timeScale(0.5), Effect.andThen(Node.every(ticks(5), add("boxed")), Leaf.add("Leaf")))
      return { all: Effect.zipWith(all, leaf.all, (a, b) => [...a, ...b]) }
    }))
    expect(written(cast, [does(Pad.A), ...quiet(8)])).toEqual([
      "3 cast", "4 node", "5 boxed", "5 cast", "7 cast", "8 node", "9 cast", "4 leaf", "8 leaf"
    ])
  })
})

describe("a change of the scale", () => {
  /** Two fighters that write down the ticks in which time passes for them. */
  class Fighter extends Node.Service<Fighter>()("Fighter", {
    make: Effect.gen(function*() {
      const stop = yield* Node.timeScale(), { all, add } = yield* diary
      yield* Node.process(add("goes"))
      yield* Node.connect(stop.over, () => add("over"))
      return { all, stop }
    })
  }) {}
  const expected = ["1 goes", "2 goes", "3 goes", "7 over", "8 goes", "9 goes"]

  it.each(["a press", "a process before them", "a process after them", "a timer"])("counts from the next tick for both, made by %s", from => {
    class Hit extends Node.Service<Hit>()("Hit", {
      make: (hit: { readonly now: boolean }) => Node.process(Effect.gen(function*() {
        if (hit.now && (yield* Node.tick) === 3) yield* Effect.flatMap(Ring, ring => ring.hit)
      }))
    }) {}
    class Ring extends Node.Contract<Ring, { readonly hit: Effect.Effect<void> }>()("Ring") {}
    const ring = Node.implement(Ring, {
      make: Effect.gen(function*() {
        let hit: Effect.Effect<void> = Effect.void
        yield* Hit.add("Before", { now: from === "a process before them" })
        const one = yield* Fighter.add("One")
        if (from === "a timer") yield* Node.after(ticks(3), Effect.suspend(() => hit))
        if (from === "a press") yield* on("A", Effect.suspend(() => hit))
        const two = yield* Fighter.add("Two")
        yield* Hit.add("After", { now: from === "a process after them" })
        hit = Effect.all([one, two].map(({ stop }) => stop.hold(0, ticks(4))), { discard: true })
        return { hit: Effect.suspend(() => hit), all: Effect.map(Effect.all([one.all, two.all]), all => all.map(one => one.join())) }
      }) as Making<any>
    })
    const fight = { game: Node.simulation(ring as any, { input: [Pad] }), Service: undefined as any } as ReturnType<typeof game<any>>
    expect(written(fight, [...quiet(2), does(Pad.A), ...quiet(6)])).toEqual([expected.join(), expected.join()])
  })

  it("leaves the tick it is made in as it was, for all that asks", () => {
    const asked = game(Effect.gen(function*() {
      const scale = yield* Node.timeScale(), { all, add } = yield* diary
      const say = Effect.flatMap(Node.delta, seconds => add(String(Math.round(seconds * 60 * 100) / 100)))
      yield* on("A", Effect.all([say, scale.set(0.5), say, scale.set(3), say]))
      yield* Node.process(say)
      return { all }
    }))
    expect(written(asked, [does(), does(Pad.A), does(), does(Pad.A), does()])).toEqual([
      "1 1", "2 1", "2 1", "2 1", "2 1", "3 3", "4 3", "4 3", "4 3", "4 3", "5 3"
    ])
  })

  it("is refused below 0, above 100 and when it is no number, with the name of the node", () => {
    const plays = (make: Making) => () => seen(game(make), [does(Pad.A)], () => Effect.void)
    const tried = (act: (scale: Node.TimeScale) => Making) => plays(Effect.flatMap(Node.timeScale(), scale => on("A", act(scale))))
    for (const wrong of [-0.1, 100.5, NaN, Infinity]) {
      expect(plays(Node.timeScale(wrong))).toThrow(/Root.* goes from 0 to 100/s)
      expect(tried(scale => scale.set(wrong))).toThrow(/Root.* goes from 0 to 100/s)
      expect(tried(scale => scale.hold(wrong, "1 second"))).toThrow(/Root.* goes from 0 to 100/s)
    }
    expect(tried(scale => Effect.andThen(scale.set(100), scale.set(0)))).not.toThrow()
  })
})

describe("a hold", () => {
  const held = (inputs: Inputs, acts: (stop: Node.TimeScale, above: Node.TimeScale) => readonly [Making, Making, Making?]) => {
    class Fighter extends Node.Service<Fighter>()("Fighter", {
      make: Effect.gen(function*() {
        const stop = yield* Node.timeScale(), { all, add } = yield* diary
        yield* Node.process(Effect.flatMap(Node.delta, seconds => add(`${Math.round(seconds * 600) / 10}`)))
        yield* Node.connect(stop.over, () => Effect.flatMap(stop.get, scale => add(`over ${scale}`)))
        return { all, stop, left: Effect.map(stop.left, seconds => Math.round(seconds * 600) / 10) }
      })
    }) {}
    const root = game(Effect.gen(function*() {
      const above = yield* Node.timeScale(), { all, stop, left } = yield* Fighter.add("Fighter"), [a, b, c = Effect.void] = acts(stop, above)
      yield* on("A", a)
      yield* on("B", b)
      yield* on("C", c)
      return { all, left }
    }))
    return { all: written(root, inputs), left: seen(root, inputs, root => root.left) }
  }
  const [a, b, c] = [does(Pad.A), does(Pad.B), does(Pad.C)]

  it("goes back to what was set, which may change meanwhile only by `set`", () => {
    const { all, left } = held([does(), b, a, ...quiet(4)], stop => [stop.hold(0, ticks(3)), stop.set(0.5)])
    expect(all).toEqual(["1 1", "2 1", "3 0.5", "6 over 0.5", "7 0.5"])
    expect(left).toEqual([0, 0, 3, 2, 1, 0, 0])
  })
  it("is replaced by another one, also by a shorter one, and only the last says that it is over", () => {
    const { all, left } = held([a, does(), b, ...quiet(4)], stop => [stop.hold(0, ticks(10)), stop.hold(0.5, ticks(2))])
    expect(all).toEqual(["1 1", "4 0.5", "5 over 1", "5 0.5", "6 1", "7 1"])
    expect(left).toEqual([10, 9, 2, 1, 0, 0, 0])
  })
  it("is replaced in the tick in which it would have ended", () => {
    const { all } = held([a, does(), b, ...quiet(3)], stop => [stop.hold(0, ticks(2)), stop.hold(0, ticks(2))])
    expect(all).toEqual(["1 1", "5 over 1", "6 1"])
  })
  it("ends without a word when the scale is set", () => {
    const { all, left } = held([a, does(), b, ...quiet(3)], stop => [stop.hold(0, ticks(4)), stop.set(1)])
    expect(all).toEqual(["1 1", "4 1", "5 1", "6 1"])
    expect(left).toEqual([4, 3, 0, 0, 0, 0])
  })
  it("waits while a node above stands still, and goes by the scale of that one", () => {
    // It has two ticks left when the pause begins to count.
    const { all, left } = held([a, does(), b, ...quiet(4), c, ...quiet(3)], (stop, above) => [stop.hold(0, ticks(4)), above.set(0), above.set(1)])
    expect(all).toEqual(["1 1", "10 over 1", "11 1"])
    expect(left).toEqual([4, 3, 2, 2, 2, 2, 2, 2, 1, 0, 0])
    const slow = held([b, a, ...quiet(9)], (stop, above) => [stop.hold(0, ticks(4)), above.set(0.5)])
    expect(slow.all).toEqual(["1 1", "2 0.5", "10 over 1", "11 0.5"])
  })
})

describe("a node that stands still", () => {
  it("hears signals, presses, messages and who joins", () => {
    const heard = game(Effect.gen(function*() {
      yield* Node.timeScale(0)
      const { all, add } = yield* diary, bell = yield* Node.signal<string>()
      yield* Node.connect(bell, add)
      yield* Node.connect(Player.joined, ({ id }) => add(`joined ${id}`))
      yield* Node.connect(Player.left, ({ id }) => add(`left ${id}`))
      yield* on("A", bell.emit("bell"))
      yield* Node.connect(Player.anyone.told(Note), () => add("note"))
      return { all }
    }))
    const inputs = [they({ 0: [Pad.A] }), they({ 0: [], 1: [new Note()] }), they({ 0: [] })]
    expect(written(heard, inputs)).toEqual(["1 joined 0", "1 bell", "2 joined 1", "2 note", "3 left 1"])
  })

  it("can still be given a member, which waits with it", () => {
    class Foe extends Node.Service<Foe>()("Foe", {
      make: Effect.gen(function*() {
        const { all, add } = yield* diary, own = yield* Node.timeScale(2)
        yield* Node.after(ticks(4), Effect.andThen(add("strikes"), own.set(0.5)))
        yield* Node.every(ticks(3), add("beat"))
        yield* Node.process(Effect.void)
        return { all }
      })
    }) {}
    const field = game(Effect.gen(function*() {
      const world = yield* Node.timeScale(), foes = yield* Node.group("Foes", Foe)
      yield* on("A", world.hold(0, ticks(5)))
      yield* on("B", foes.spawn())
      return { all: Effect.flatMap(foes.all, foes => Effect.map(Effect.all(foes.map(foe => foe.all)), all => all.flat())) }
    }))
    // Born in tick 4 while the world stands until tick 7. From 8 on two pass in each tick, and from 10 on a half.
    expect(written(field, [...quiet(1), does(Pad.A), ...quiet(1), does(Pad.B), ...quiet(12)]))
      .toEqual(["9 strikes", "9 beat", "13 beat"])
  })
})

describe("a fast tick", () => {
  it("rings a timer once for each period, until its handler stops it, starts it over or ends the node", () => {
    const fast = (act: (timer: () => Node.Timer) => Making) => written(game(Effect.gen(function*() {
      yield* Node.timeScale(3)
      const { all, add } = yield* diary, rings = yield* Node.state(0)
      let timer!: Node.Timer
      timer = yield* Node.every(ticks(1), Effect.gen(function*() {
        yield* rings.update(n => n + 1)
        yield* add(`${yield* rings.get}`)
        if ((yield* rings.get) === 5) yield* act(() => timer)
      }))
      return { all }
    })), quiet(4))
    const upTo = (...last: readonly string[]) => ["1 1", "1 2", "1 3", "2 4", "2 5", ...last]
    expect(fast(() => Effect.void)).toEqual(upTo("2 6", "3 7", "3 8", "3 9", "4 10", "4 11", "4 12"))
    expect(fast(timer => timer().stop)).toEqual(upTo())
    // It starts from the moment of its tick, so what was left of tick 2 is not counted twice.
    expect(fast(timer => timer().start())).toEqual(upTo("3 6", "3 7", "3 8", "4 9", "4 10", "4 11"))
  })
  it("rings no more for a node that its handler ended", () => {
    class Bomb extends Node.Service<Bomb>()("Bomb", {
      make: Effect.flatMap(Node.signal(), bang => Effect.as(Node.every(ticks(1), Effect.andThen(bang.emit(), Node.free)), { bang }))
    }) {}
    expect(written(game(Effect.gen(function*() {
      yield* Node.timeScale(3)
      const { all, add } = yield* diary, bombs = yield* Node.group("Bombs", Bomb, bomb => Node.connect(bomb.bang, () => add("bang")))
      yield* bombs.spawn()
      return { all }
    })), quiet(3))).toEqual(["1 bang"])
  })
})

describe("what a timer has left", () => {
  const asked = (scale: number | undefined) => game(Effect.gen(function*() {
    if (scale !== undefined) yield* Node.timeScale(scale)
    const { all, add } = yield* diary
    let late!: Node.Timer
    const say = (when: string) => Effect.suspend(() => Effect.flatMap(late.left, left => add(`${when} ${Math.round(left * 600) / 10}`)))
    yield* Node.after(ticks(3), say("before it"))
    late = yield* Node.timer(ticks(8))
    yield* Node.after(ticks(3), say("after it"))
    yield* on("A", Effect.andThen(late.start(), say("started")))
    yield* on("B", say("pressed"))
    yield* Node.process(say("process"))
    return { all }
  }))
  it("has this tick ahead until the timers have run, as it always did", () => {
    for (const scale of [undefined, 1]) expect(written(asked(scale), [does(Pad.A), does(Pad.B), ...quiet(2)])).toEqual([
      "1 started 8", "1 process 8", "2 pressed 8", "2 process 7", "3 before it 7", "3 after it 6", "3 process 6", "4 process 5"
    ])
  })
  it("is told in the seconds of its node", () => {
    expect(written(asked(0.5), [does(Pad.A), does(Pad.B), ...quiet(5)])).toEqual([
      "1 started 8", "1 process 8", "2 pressed 8", "2 process 7.5", "3 process 7", "4 process 6.5", "5 process 6",
      "6 before it 6", "6 after it 5.5", "6 process 5.5", "7 process 5"
    ])
  })
})

describe("a commit", () => {
  it("is not written by time that passes, however fast", async () => {
    const waiting = game(Effect.gen(function*() {
      const scale = yield* Node.timeScale(0.5)
      yield* Node.every("1 minute", Effect.void)
      yield* on("A", scale.set(0))
    }))
    const story = await Effect.runPromise(Story.simulate(waiting.game)), roots: unknown[] = []
    for (const press of [false, false, true, false, true, false]) {
      if (press) story.press(Player.Id.make("0"), Pad.A)
      story.tick()
      roots.push((story.state.game as unknown as { image: { root: unknown } }).image.root)
    }
    // Only the press in tick 3 changes something.
    expect(roots.map(root => roots.indexOf(root))).toEqual([0, 0, 2, 2, 2, 2])
  })
})

describe("what a node does with its time", () => {
  type Fraction = readonly [over: number, under: number]
  // The scale from the start, and the one that a press in tick 3 sets.
  const changes: readonly (readonly [Fraction, Fraction])[] = [
    [[0, 1], [0, 1]], [[1, 10], [1, 10]], [[1, 2], [1, 2]], [[1, 3], [1, 3]], [[1, 1], [1, 1]], [[3, 1], [3, 1]],
    [[1, 1], [1, 2]], [[1, 1], [0, 1]], [[0, 1], [1, 1]], [[3, 1], [1, 3]], [[1, 2], [3, 1]]
  ]
  const named = changes.map(both => [both.map(of => of.join(" / ")).join(", then "), ...both] as const)
  const round = (value: number) => Math.round(value * 1e6) / 1e6
  /** How much has passed for the node between two ticks, and the first tick in which so much has passed. */
  const clock = (from: Fraction, to: Fraction) => {
    // In whole parts of 1 / 30, so that nothing is lost.
    const parts = (tick: number) => Math.min(tick, 3) * 30 * from[0] / from[1] + Math.max(0, tick - 3) * 30 * to[0] / to[1]
    const passed = (tick: number, since = 0) => (parts(tick) - parts(since)) / 30
    return { passed, first: (length: number, since = 0) => range(count).find(tick => tick > since && passed(tick, since) >= length) ?? Infinity }
  }
  const count = 60, inputs = [does(Pad.A), does(), does(Pad.B), ...quiet(count - 3)]
  /** The lines of a diary that come in time, in their order. */
  const lines = (...all: readonly (readonly [tick: number, what: string])[]) =>
    all.filter(([tick]) => tick <= count).map(([tick, what]) => `${tick} ${what}`)

  it.each(named)("abilities cool down, get their charges back and are cast at %s", (_, from, to) => {
    const { passed, first } = clock(from, to)
    const mage = game(Effect.gen(function*() {
      const { all, add } = yield* diary, scale = yield* Node.timeScale(from[0] / from[1])
      const kit = yield* Ability.make<{ Dash: void; Hit: void }>()("Kit", { groups: { arms: ticks(5) } }, () => ({
        Dash: { charges: { max: 2, every: ticks(4) }, cast: Timeline.call(add("dash")) },
        Hit: { group: "arms", cooldown: ticks(3), cast: Timeline.sequence(Timeline.wait(ticks(2)), Timeline.call(add("hit"))) }
      }))
      yield* on("A", Effect.orDie(Effect.all([kit.cast("Dash"), kit.cast("Dash"), kit.cast("Hit")])))
      yield* on("B", scale.set(to[0] / to[1]))
      yield* Node.connect(kit.ended, ({ ability, completed }) => ability === "Hit" ? add(`done ${completed}`) : Effect.void)
      return { all, dashes: kit.charges("Dash"), refusal: kit.refusal("Hit"), casting: kit.casting }
    }) as Making<any>)
    const done = first(2, 1)
    expect(written(mage, inputs)).toEqual(["1 dash", "1 dash", ...lines([done, "hit"], [done, "done true"])])
    const inTicks = (seconds: number) => round(seconds * 60)
    expect(seen(mage, inputs, root => Effect.all([root.dashes, root.refusal, root.casting]) as Effect.Effect<[
      Ability.Charges, Ability.Refusal | undefined, { readonly at: number; readonly left: number } | undefined
    ]>).map(([{ count, next }, refusal, casting]) => [
      count, next && inTicks(next), refusal?._tag, refusal && "left" in refusal ? inTicks(refusal.left!) : undefined, casting && [inTicks(casting.at), inTicks(casting.left)]
    ])).toEqual(range(count).map(tick => {
      const past = passed(tick, 1), back = Math.min(2, Math.floor(past / 4))
      return [
        back, back < 2 ? round((back + 1) * 4 - past) : undefined,
        ...past < 2 ? ["Busy", round(2 - past), [round(past), round(2 - past)]]
          : [...past < 5 ? ["Cooldown", round(5 - past)] : [undefined, undefined], undefined]
      ]
    }))
  })

  it.each(named)("clips play, fade and pass their markers at %s", (_, from, to) => {
    const { passed, first } = clock(from, to)
    const Legs = Animation.model({
      initial: "Walk",
      clips: { Walk: { ticks: 8, markers: { Step: [2, 6] } }, Jump: { ticks: 5, blend: 4, markers: { Top: 3 }, next: "Walk" } }
    })
    const walker = game(Effect.gen(function*() {
      const { all, add } = yield* diary, scale = yield* Node.timeScale(from[0] / from[1]), legs = yield* Animation.add("Legs", Legs)
      yield* on("A", legs.play("Jump"))
      yield* on("B", scale.set(to[0] / to[1]))
      yield* Node.connect(legs.markers.Step, () => add("step"))
      yield* Node.connect(legs.markers.Top, () => add("top"))
      yield* Node.connect(legs.ended, clip => add(`end of ${clip}`))
      return { all, pose: legs.pose }
    }) as Making<any>)
    // It takes its turn after the press, so the jump has all of tick 1. What is left of the tick in which it ends is lost.
    const landed = first(5), steps = range(count).filter(tick => tick > landed).flatMap(tick => {
      const heard = (tick: number) => Math.floor((passed(tick, landed) + 2) / 4)
      return Array.from({ length: heard(tick) - heard(tick - 1) }, () => [tick, "step"] as const)
    })
    expect(written(walker, inputs)).toEqual(lines([first(3), "top"], [landed, "end of Jump"], ...steps))
    expect(seen(walker, inputs, root => root.pose as Effect.Effect<Animation.Pose>).map(pose =>
      pose.map(({ name, time, weight }) => [name, round(time * 60), round(weight)]))).toEqual(range(count).map(tick => {
      const past = passed(tick)
      if (tick >= landed) return [["Walk", round(passed(tick, landed)), 1]]
      return [
        ...past > 0 ? [["Jump", round(past), round(Math.min(1, past / 4))]] : [],
        ...past < 4 ? [["Walk", round(past), round(1 - past / 4)]] : []
      ]
    }))
  })

  it.each(named)("a behavior tree goes through its tasks at %s", (_, from, to) => {
    const { passed, first } = clock(from, to)
    const guard = game(Effect.gen(function*() {
      const { all, add } = yield* diary, scale = yield* Node.timeScale(from[0] / from[1])
      const mind = yield* Behavior.make(Behavior.sequence(
        Behavior.action("Begin", add("begin")), Behavior.wait("Rest", ticks(3)),
        Behavior.action("Work", elapsed => elapsed < 2 / 60 ? Effect.succeed("Running" as const) : add("worked"))
      ))
      yield* on("B", scale.set(to[0] / to[1]))
      return { all, elapsed: mind.elapsed }
    }) as Making<any>)
    // A task that begins in a tick has all of it, and is asked again in the next one.
    const expected: (readonly [number, string])[] = []
    for (let tick = first(0.001); tick <= count;) {
      const worked = first(2, first(3, tick - 1)) + 1
      expected.push([tick, "begin"], [worked, "worked"])
      tick = worked + 1
      while (tick <= count && passed(tick, tick - 1) === 0) tick++
    }
    expect(written(guard, inputs)).toEqual(lines(...expected))
    const begun = first(0.001), rested = first(3, begun - 1)
    expect(seen(guard, inputs, root => root.elapsed as Effect.Effect<number>).slice(0, Math.min(count, rested)).map(it => round(it * 60)))
      .toEqual(range(Math.min(count, rested)).map(tick => round(passed(tick))))
  })

  it.each(named)("the systems of a world run at %s", (_, from, to) => {
    const { passed } = clock(from, to)
    const Walk = Component.struct("Walk", { x: Field.f64(), runs: Field.f64(), rare: Field.f64(), tick: Field.f64() })
    const Walking = Query.make({ write: { walk: Walk } }), Walker = Prefab.make("Walker", { walk: Walk })
    const Move = System.define("Move", { phase: Phase.motion, query: Walking }).make(({ rows, dt, tick }) => {
      rows.forEach(({ walk }) => { walk.x += dt, walk.runs++, walk.tick = tick })
    })
    const Rare = System.define("Rare", { phase: Phase.motion, query: Walking, after: ["Move"] })
      .make(({ rows }) => { rows.forEach(({ walk }) => { walk.rare++ }) }).pipe(System.every(4))
    const Land = World.define({ components: [Walk], systems: [Move, Rare] })
    const land = game(Effect.gen(function*() {
      const scale = yield* Node.timeScale(from[0] / from[1])
      const field = yield* World.add("Field", Land, world => { world.spawn(Walker, { walk: { x: 0, runs: 0, rare: 0, tick: 0 } }) })
      yield* on("B", scale.set(to[0] / to[1]))
      return { all: Effect.succeed([]), walk: Effect.map(field.view, view => view.rows(Walking)[0]!.walk) }
    }))
    written(land, inputs)
    let runs = 0, rare = 0, last = 0
    expect(seen(land, inputs, root => root.walk).map(({ x, ...rest }) => ({ ...rest, x: round(x * 60) }))).toEqual(range(count).map(tick => {
      if (passed(tick, tick - 1) > 0) runs++, last = tick
      // At most once in a tick, also when several multiples of four ticks lie in it.
      if (Math.floor(passed(tick) / 4) > Math.floor(passed(tick - 1) / 4)) rare++
      return { runs, rare, tick: last, x: round(passed(tick)) }
    }))
  })

  it("a pose of the page does not swing while time stands still", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    let pose: Animation.Pose = []
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        const scale = yield* Node.timeScale(0.5)
        const legs = yield* Animation.add("Legs", Animation.model({ initial: "Walk", clips: { Walk: { ticks: 60 } } }))
        const shown = Node.between(legs.pose, Animation.mix)
        yield* Canvas.paint(() => Effect.map(shown, now => { pose = now; return null }))
        return { scale }
      })
    }) {}
    const view = Browser.surface(Page, { size: [10, 10] }), story = yield* Story.run(view)
    const drawn = () => [0, 0.5, 1].map(alpha => {
      story.paint(view, { alpha })
      return round(pose[0]!.time * 60)
    })
    yield* story.tick(4)
    expect(drawn()).toEqual([1.5, 1.75, 2])
    yield* story.click(Page, page => page.scale.set(0))
    expect(drawn()).toEqual([1.5, 1.75, 2])
    yield* story.tick(2)
    expect(drawn()).toEqual([2, 2, 2])
    yield* story.click(Page, page => page.scale.set(3))
    yield* story.tick()
    expect(drawn()).toEqual([2, 3.5, 5])
  })).pipe(Effect.provide(Canvas.layer))))
})

describe("a page", () => {
  class Item extends Node.Service<Item>()("Item", { make: (_: Node.Reading<string>) => Effect.void }) {}
  class Shelf extends Node.Service<Shelf>()("Shelf", {
    make: Effect.gen(function*() {
      const scale = yield* Node.timeScale(), items = yield* Node.state<readonly string[]>([])
      const frames = yield* Node.state<readonly number[]>([]), beats = yield* Node.state(0), turns = yield* Node.state(0)
      yield* Node.frame(seconds => frames.update(all => [...all, seconds]))
      yield* Node.every(ticks(2), beats.update(n => n + 1))
      yield* Node.process(turns.update(n => n + 1))
      yield* Node.each("Items", Item, items.get, item => item)
      return {
        scale, items, frames: frames.get, beats: beats.get, turns: turns.get, there: Effect.map(Node.all(Item), all => all.length)
      }
    })
  }) {}

  it("slows and stops its own nodes, and a list still follows its items", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const story = yield* Story.run(Browser.node(Shelf, h => h.div()))
    const now = story.read(shelf => Effect.all([shelf.frames, shelf.beats, shelf.turns, shelf.there]))
    yield* story.tick(4)
    yield* story.display(0.02)
    expect(yield* now).toEqual([[0.02], 2, 4, 0])
    yield* story.click(Shelf, shelf => shelf.scale.set(0.5))
    // The display is still on its way to the last tick, for which the change does not count.
    yield* story.display(0.02)
    yield* story.tick(4)
    yield* story.display(0.02)
    expect(yield* now).toEqual([[0.02, 0.02, 0.01], 3, 8, 0])
    yield* story.click(Shelf, shelf => Effect.andThen(shelf.scale.set(0), shelf.items.set(["a", "b"])))
    yield* story.tick(4)
    yield* story.display(0.02)
    expect(yield* now).toEqual([[0.02, 0.02, 0.01], 3, 8, 2])
    yield* story.click(Shelf, shelf => Effect.andThen(shelf.scale.hold(3, ticks(2)), shelf.items.set(["b"])))
    yield* story.tick(4)
    yield* story.display(0.02)
    expect(yield* now).toEqual([[0.02, 0.02, 0.01], 6, 10, 1])
  }))))
})

it("a tool shows the scale of a node, and all that takes time in ticks", () => {
  const held = game(Effect.gen(function*() {
    yield* Node.every(ticks(6), Effect.void)
    const scale = yield* Node.timeScale(0.5)
    const fade = yield* Tween.make(0), film = yield* Timeline.make({ autoplay: false, play: Timeline.wait(ticks(9)) })
    const kit = yield* Ability.make<{ Dash: void; Hit: void }>()("Kit", { groups: { arms: ticks(5) } }, () => ({
      Dash: { charges: { max: 2, every: ticks(4) }, cast: Timeline.call(Effect.void) }, Hit: { group: "arms", cooldown: ticks(10), cast: Timeline.call(Effect.void) }
    }))
    const mind = yield* Behavior.make(Behavior.wait("Idle", "1 second"))
    yield* Node.process(Effect.flatMap(Node.tick, tick =>
      tick === 4 ? Effect.orDie(Effect.all([fade.to(1, ticks(8)), film.play, kit.cast("Dash"), kit.cast("Hit")]))
      : tick === 6 ? scale.hold(0, ticks(10)) : Effect.void))
    return { scale, active: mind.active }
  }) as Making)
  const story = Effect.runSync(Story.simulate(held.game)), shown = () => Inspect.nodes(story.state.game).flatMap(({ state }) => state)
  // Two ticks of the node are over in the fourth of the match, and three in the sixth.
  story.tick(6)
  const paused = [
    { name: "Timer", value: { left: 3, every: 6 } },
    { name: "Time scale", value: 0 }, { name: "scale", value: 0.5 }, { name: "Hold", value: 0 }, { name: "Timer", value: { left: 10, every: 0 } },
    { name: "State 5", value: { from: 0, to: 1, since: 2, length: 8, ease: "linear" } },
    { name: "State 6", value: { at: 0, since: 2, over: false } },
    expect.objectContaining({ value: { pools: {}, ready: { Hit: 12 }, groups: { arms: 7 }, charges: { Dash: { count: 1, since: 2 } } } }),
    { name: "active", value: { active: "Idle", elapsed: 3 } }
  ]
  expect(shown()).toEqual(expect.arrayContaining(paused))
  // Only the hold goes on.
  story.tick(4)
  paused[4] = { name: "Timer", value: { left: 6, every: 0 } }
  expect(shown()).toEqual(expect.arrayContaining(paused))
  story.tick(6)
  expect(shown().slice(1, 5)).toEqual([
    { name: "Time scale", value: 0.5 }, { name: "scale", value: 0.5 }, { name: "Hold", value: null }, { name: "Timer", value: null }
  ])
})
