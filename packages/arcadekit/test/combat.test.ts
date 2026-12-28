/** What a hit does to the time of who strikes and who is struck. */
import { Effect, Option, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Session } from "arcadekit"
import { Ability } from "arcadekit/abilities"
import { Browser, Canvas } from "arcadekit/browser"
import { HitStop } from "arcadekit/combat"
import { Story } from "arcadekit/testing"
import { Timeline } from "arcadekit/timeline"
import { does, everywhere, quiet, through, ticks } from "./everywhere.ts"

const Pad = Input.actions("Pad", { Hit: Input.button(), Lean: Input.axis() })

interface Rules {
  readonly keeps?: number
  /** In ticks. */
  readonly within?: number
}
/** Takes a step in each tick of its own, by its own code and declared before the hit stop. A knock makes the steps longer. */
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.fnUntraced(function*({ keeps, within }: Rules) {
    const x = yield* Node.state(0), step = yield* Node.state(1), log = yield* Node.state<readonly string[]>([]), gone = yield* Node.signal()
    yield* Node.process(Effect.flatMap(step.get, step => x.update(x => x + step)))
    yield* Node.connect(gone, () => Node.free)
    const stop = yield* HitStop.make({
      ...(keeps !== undefined && { keeps }), ...(within !== undefined && { within: ticks(within) }),
      release: (knock: number) => Effect.gen(function*() {
        const tick = yield* Node.tick
        yield* step.update(step => step + knock)
        yield* log.update(all => [...all, `${knock}@${tick}`])
      })
    })
    return { x: x.get, log: log.get, stop, leave: gone.emit() }
  })
}) {}

type Hit = readonly [tick: number, by: number | null, target: number, length: number, knock?: number]
interface Fight {
  /** Who of the three strikes whom in which tick, and for how many ticks. Nobody is a hazard. */
  readonly hits?: readonly Hit[]
  /** Who is held in which tick, before the hits of that tick. */
  readonly holds?: readonly (readonly [tick: number, who: number, length: number])[]
  readonly leaves?: readonly (readonly [tick: number, who: number])[]
  /** How long a press stops 1 for. */
  readonly press?: number
  /** How fast time goes around them, tick by tick, and 1 after that. */
  readonly world?: readonly number[]
  readonly rules?: readonly [Rules, Rules, Rules]
}
class Ring extends Node.Service<Ring>()("Ring", {
  make: Effect.fnUntraced(function*({ hits = [], holds = [], leaves = [], press = 0, world = [], rules = [{}, {}, {}] }: Fight) {
    const all = yield* Node.box("World", Node.timeScale(Effect.map(Node.tick, tick => world[tick - 1] ?? 1)),
      Effect.forEach(rules, (rules, i) => Walker.add(`Walker${i}`, rules)))
    yield* Node.connect(Input.pressed(Pad.Hit), () => all[1]!.stop.hit({ for: ticks(press), knock: 0 }))
    yield* Node.process(Effect.gen(function*() {
      const tick = yield* Node.tick
      for (const [at, who, length] of holds) if (at === tick) yield* all[who]!.stop.hold(ticks(length))
      for (const [at, by, target, length, knock = 0] of hits) if (at === tick) {
        yield* all[target]!.stop.hit({ for: ticks(length), by: by === null ? undefined : all[by]!.stop, knock })
      }
      for (const [at, who] of leaves) if (at === tick) yield* all[who]!.leave
    }))
    const there = (tick: number, who: number) => !leaves.some(([at, one]) => one === who && at <= tick)
    return Effect.flatMap(Node.tick, tick => Effect.forEach(all, (it, who) =>
      there(tick, who) ? Effect.all({ x: it.x, log: it.log }) : Effect.succeed({ x: NaN, log: [] as readonly string[] })))
  })
}) {}
const ring = (props: Fight) => {
  class Bout extends Node.Service<Bout>()("Bout", { make: Effect.map(Ring.add("Ring", props), see => ({ see })) }) {}
  return { Bout, Game: Node.simulation(Bout, { input: [Pad], players: 1 }) }
}
/** The ticks in which each of the three stood still, and what was released when. */
function fight(props: Fight, count: number, presses: readonly number[] = []) {
  const { Bout, Game } = ring(props)
  const seen = through(Game, Bout, Array.from({ length: count }, (_, i) => presses.includes(i + 1) ? does(Pad.Hit) : does()), ({ see }) => see)
  return [0, 1, 2].map(who => ({
    still: seen.flatMap((all, i) => all[who]!.x === (seen[i - 1]?.[who]!.x ?? 0) ? [i + 1] : []), log: seen.at(-1)![who]!.log
  }))
}
/** How long something stood still after each of these ticks, until the next of them. */
const lengths = (still: readonly number[], hits: readonly number[]) =>
  hits.map((tick, i) => still.filter(one => one > tick && one <= (hits[i + 1] ?? Infinity)).length)
const from = (first: number, count: number) => Array.from({ length: count }, (_, i) => first + i)

describe("a hit stop", () => {
  it("stops who strikes and who is struck from the next tick on, and nobody else", () => {
    const [red, blue, other] = fight({ hits: [[5, 0, 1, 4, 2]] }, 20)
    expect(red!.still).toEqual([6, 7, 8, 9])
    expect(blue!.still).toEqual([6, 7, 8, 9])
    expect(other!.still).toEqual([])
    // A trap has no hit stop of its own.
    expect(fight({ hits: [[5, null, 1, 4]] }, 20).map(it => it.still.length)).toEqual([0, 4, 0])
  })

  it("releases a knock in the last tick that stands still, so the first one that moves has it", () => {
    const { Bout, Game } = ring({ hits: [[5, 0, 1, 4, 2]] })
    const xs = through(Game, Bout, quiet(12), ({ see }) => see).map(all => all[1]!)
    expect(xs.at(-1)!.log).toEqual(["2@9"])
    expect(xs.map(({ x }) => x)).toEqual([1, 2, 3, 4, 5, 5, 5, 5, 5, 8, 11, 14])
    // No stop, no wait.
    expect(fight({ hits: [[5, 0, 1, 0, 2]] }, 12)[1]).toEqual({ still: [], log: ["2@5"] })
  })

  it("ends when the longest one does, and releases every knock then in the order of the hits", () => {
    const rules = [{ keeps: 1 }, { keeps: 1 }, {}] as const
    const [red, blue] = fight({ rules, hits: [[2, 0, 1, 10, 1], [4, 0, 1, 2, 5], [6, 0, 1, 10, 7]] }, 30)
    expect(blue).toEqual({ still: from(3, 14), log: ["1@16", "5@16", "7@16"] })
    expect(red!.still).toEqual(blue!.still)
  })

  it("ends in the same tick, whether a press or a process lands a second hit", () => {
    const rules = [{}, { keeps: 1 }, {}] as const
    for (const pace of [1, 0.5, 0.25]) for (const left of [1, 2, 3, 4, 5]) {
      const world = Array<number>(100).fill(pace), when = 10 + Math.round((6 - left) / pace), first = [10, null, 1, 6] as const
      const byProcess = fight({ rules, world, hits: [first, [when, null, 1, 3]] }, 60), byPress = fight({ rules, world, hits: [first], press: 3 }, 60, [when])
      expect(byPress[1]!.still, `pace ${pace}, ${left} left`).toEqual(byProcess[1]!.still)
      expect(byProcess[1]!.still.length).toBe(Math.max(6, 6 - left + 3) / pace)
    }
  })

  it("lasts as long in the time around it, and waits while that stands still", () => {
    expect(fight({ hits: [[2, 0, 1, 4]], world: [1, 1, ...Array<number>(20).fill(0.5)] }, 20)[1]!.still).toEqual(from(3, 8))
    const paused = fight({ hits: [[2, 0, 1, 4, 1]], world: [1, 1, 1, 1, ...Array<number>(10).fill(0)] }, 25)[1]!
    expect(paused).toEqual({ still: from(3, 14), log: ["1@16"] })
  })

  it("is a tick or more for a first hit, however short, and none for zero", () => {
    expect([0.2, 1, 1.4, 0].map(length => fight({ hits: [[5, 0, 1, length]] }, 12)[1]!.still.length)).toEqual([1, 1, 1, 0])
  })

  it("holds a node without a hit, which nothing shortens, so a last blow can last", () => {
    const at = [10, 22, 34, 46], hits = at.map((tick): Hit => [tick, 0, 1, 8, 1])
    const [red, blue] = fight({ hits, holds: [[46, 0, 20], [46, 1, 20]] }, 80)
    expect(lengths(blue!.still, at)).toEqual([8, 6, 4, 20])
    expect(red!.still).toEqual(blue!.still)
    expect(blue!.log.at(-1)).toBe("1@66")
  })

  it("goes on for one side when the other is freed, which releases nothing", () => {
    const alone = fight({ hits: [[10, 0, 1, 6, 1]] }, 30)
    expect(fight({ hits: [[10, 0, 1, 6, 1]], leaves: [[12, 0]] }, 30)[1]).toEqual(alone[1])
    expect(fight({ hits: [[10, 0, 1, 6, 1]], leaves: [[12, 1]] }, 30)[0]).toEqual(alone[0])
    // An arrow can land when its archer is gone.
    expect(fight({ hits: [[14, 0, 1, 6, 1]], leaves: [[12, 0]] }, 30)[1]).toEqual({ still: from(15, 6), log: ["1@20"] })
  })

  it("does not take a share that is none", () => {
    for (const keeps of [-0.1, 1.1, NaN]) expect(() => fight({ rules: [{ keeps }, {}, {}] }, 1)).toThrow("Expected 0 to 1")
  })
})

describe("repeated hits", () => {
  it("stop for less and less, and in full again after a while without one", () => {
    const at = Array.from({ length: 10 }, (_, i) => 2 + i * 12), [red, blue] = fight({ hits: at.map(tick => [tick, 0, 1, 8]) }, 140)
    expect(lengths(blue!.still, at)).toEqual([8, 6, 4, 3, 2, 1, 1, 1, 0, 0])
    expect(red!.still).toEqual(blue!.still)
    // 30 ticks of their own. Those that they stand still do not count.
    const second = (tick: number) => lengths(fight({ hits: [[2, 0, 1, 8], [tick, 0, 1, 8]] }, 80)[1]!.still, [2, tick])
    expect(second(2 + 8 + 29)).toEqual([8, 6])
    expect(second(2 + 8 + 30)).toEqual([8, 8])
    const rules = [{ within: 5, keeps: 0.5 }, { within: 5, keeps: 0.5 }, {}] as const
    const own = [2, 2 + 8 + 4, 2 + 8 + 4 + 4 + 5]
    expect(lengths(fight({ rules, hits: own.map(tick => [tick, 0, 1, 8]) }, 60)[1]!.still, own)).toEqual([8, 4, 8])
  })

  it("cannot hold anybody for good", () => {
    const hail = from(2, 200).map((tick): Hit => [tick, null, 1, 6, 1]), { still, log } = fight({ hits: hail }, 202)[1]!
    expect(still.length).toBeLessThan(10)
    expect(log.length).toBe(200)
  })

  it("get shorter for who runs through many targets, and one swing counts once", () => {
    const at = [10, 22, 34, 80], [red, blue, green] = fight({ hits: [[10, 0, 1, 8], [22, 0, 2, 8], [34, 0, 1, 8], [80, 0, 2, 8]] }, 100)
    expect(lengths(red!.still, at)).toEqual([8, 6, 4, 8])
    expect(lengths(blue!.still, [10, 34])).toEqual([8, 4])
    expect(lengths(green!.still, [22, 80])).toEqual([6, 8])
    expect(fight({ hits: [[10, 0, 1, 8], [10, 0, 2, 8]] }, 40).map(it => it.still.length)).toEqual([8, 8, 8])
  })

  it("get shorter for who is struck by many, and two who strike in one tick go on together", () => {
    const [red, blue, green] = fight({ hits: [[10, 0, 1, 8], [10, 2, 1, 8], [30, 0, 1, 8], [50, 2, 1, 8]] }, 80)
    expect(lengths(blue!.still, [10, 30, 50])).toEqual([8, 6, 4])
    expect(lengths(red!.still, [10, 30, 50])).toEqual([8, 6, 0])
    expect(lengths(green!.still, [10, 30, 50])).toEqual([8, 0, 4])
  })

  it("leave a full stop for the first hit back", () => {
    const at = [10, 22, 34, 46, 58], [red, blue] = fight({ hits: [...at.slice(0, 4).map((tick): Hit => [tick, 0, 1, 8]), [58, 1, 0, 8]] }, 80)
    expect(lengths(red!.still, at)).toEqual([8, 6, 4, 3, 8])
    expect(blue!.still).toEqual(red!.still)
  })

  it("last for the shorter of what both sides allow", () => {
    const at = [10, 22, 34], hits = at.map((tick): Hit => [tick, 0, 1, 8]), one = { keeps: 1 }
    const stops = (...rules: NonNullable<Fight["rules"]>) => lengths(fight({ rules, hits }, 60)[1]!.still, at)
    expect(stops({}, one, {})).toEqual([8, 6, 4])
    expect(stops(one, {}, {})).toEqual([8, 6, 4])
    expect(stops(one, one, {})).toEqual([8, 8, 8])
  })
})

describe("a hit stop in a game", () => {
  it("comes out the same after a rollback, a checkpoint and a replay from any tick", () => {
    /** Small and always the same. */
    const dice = (seed: number) => (max: number) => (seed = seed * 48271 % 2147483647) % max
    for (let seed = 1; seed <= 6; seed++) {
      const roll = dice(seed * 7919), pace = [1, 0.5, 0.3, 2][seed % 4]!
      const hits = Array.from({ length: 14 }, (): Hit => [2 + roll(45), [null, 0, 1, 2][roll(4)]!, roll(3), roll(9), 1 + roll(5)])
      everywhere(ring({ hits, press: 1 + roll(6), world: Array.from({ length: 50 }, (_, i) => i % 20 < 8 ? pace : 1) }).Game,
        Array.from({ length: 50 }, () => roll(8) === 0 ? does(Pad.Hit) : does()))
    }
  })

  it("keeps a knock that JSON does not hold in a checkpoint", () => {
    class Thrown extends Node.Service<Thrown>()("Thrown", {
      make: Effect.gen(function*() {
        const got = yield* Node.state(0)
        const stop = yield* HitStop.make({
          release: (by: Option.Option<number>) => got.set(Option.getOrElse(by, () => -1)), schema: Schema.Option(Schema.Finite)
        })
        yield* Node.process(Effect.flatMap(Node.tick, tick => tick === 3 ? stop.hit({ for: ticks(5), knock: Option.some(7) }) : Effect.void))
        return { got: got.get }
      })
    }) {}
    const Game = Node.simulation(Thrown, { input: [Pad], players: 1 })
    everywhere(Game, quiet(12))
    expect(through(Game, Thrown, quiet(12), ({ got }) => got)).toEqual([0, 0, 0, 0, 0, 0, 0, 7, 7, 7, 7, 7])
  })

  it("stops the abilities of a fighter", () => {
    class Swinger extends Node.Service<Swinger>()("Swinger", {
      make: Effect.fnUntraced(function*({ length }: { readonly length: number }) {
        const stop = yield* HitStop.make(), done = yield* Node.state(0)
        const kit = yield* Ability.make<{ Swing: void }>()("Kit", {}, () => ({
          Swing: { cooldown: ticks(20), cast: Timeline.sequence(Timeline.wait(ticks(10)), Timeline.call(Effect.flatMap(Node.tick, done.set))) }
        }))
        yield* Node.after(ticks(1), Effect.ignore(kit.cast("Swing")))
        yield* Node.process(Effect.flatMap(Node.tick, tick => tick === 4 ? stop.hit({ for: ticks(length) }) : Effect.void))
        return { done: done.get, cooling: Effect.map(kit.refusal("Swing"), Boolean) }
      })
    }) {}
    const ends = (length: number) => {
      class Room extends Node.Service<Room>()("Room", { make: Swinger.add("Swinger", { length }) }) {}
      const seen = through(Node.simulation(Room, { input: [Pad], players: 1 }), Room, quiet(40), it => Effect.all(it))
      return { done: seen.at(-1)!.done, ready: seen.findLastIndex(it => it.cooling) }
    }
    const free = ends(0)
    expect(ends(6)).toEqual({ done: free.done + 6, ready: free.ready + 6 })
  })

  it("releases as the node that was hit, whoever hit it", () => {
    class Led extends Node.Service<Led>()("Led", {
      make: Effect.gen(function*() {
        const went = yield* Node.state(0)
        const stop = yield* HitStop.make({ release: (_: number) => Effect.flatMap(Input.read(Pad), ({ Lean }) => went.set(Lean)) })
        return { went: went.get, stop }
      })
    }) {}
    class Glass extends Node.Service<Glass>()("Glass", {
      make: Effect.map(HitStop.make({ release: (_: number) => Node.free }), stop => ({ stop }))
    }) {}
    class Room extends Node.Service<Room>()("Room", {
      make: Effect.gen(function*() {
        const led = yield* Led.add("Led"), glasses = yield* Node.group("Glasses", Glass)
        yield* glasses.spawn()
        yield* Node.connect(Input.pressed(Pad.Hit), () => Effect.gen(function*() {
          yield* led.stop.hit({ for: ticks(3), knock: 1 })
          // No stop, so it is released within the press of the room.
          for (const glass of yield* glasses.all) yield* glass.stop.hit({ for: 0, knock: 1 })
        }))
        return { went: led.went, glasses: Effect.map(glasses.all, all => all.length) }
      })
    }) {}
    const lean = (by: number): Input.Frame => ({ ...Input.neutral, actions: { [Pad.Lean.id]: by } })
    const inputs = [does(), does(Pad.Hit), does(), does(), { ...does(), frames: { 0: lean(-1) } }, does()]
    const seen = through(Node.simulation(Room, { input: [Pad], players: 1 }), Room, inputs, room => Effect.all(room))
    expect(seen.map(({ went }) => went)).toEqual([0, 0, 0, 0, -1, -1])
    expect(seen.map(({ glasses }) => glasses)).toEqual([1, 0, 0, 0, 0, 0])
  })

  it.effect("lets the page stand still with the fighter, and shake it while its own time goes on", () => Effect.gen(function*() {
    class Dummy extends Node.Service<Dummy>()("Dummy", {
      make: Effect.gen(function*() {
        const stop = yield* HitStop.make()
        yield* Node.process(Effect.flatMap(Node.tick, tick => tick === 5 ? stop.hit({ for: ticks(6) }) : Effect.void))
        return { stop }
      })
    }) {}
    class Legs extends Node.Service<Legs>()("Legs", {
      make: Effect.gen(function*() {
        const steps = yield* Node.state(0)
        yield* Node.process(steps.update(n => n + 1))
        return { steps: steps.get }
      })
    }) {}
    class DummyView extends Node.Service<DummyView>()("DummyView", {
      make: Effect.fnUntraced(function*({ stop }: Node.Observed<typeof Dummy>) {
        const legs = yield* Node.box("Body", Node.timeScale(stop.pace), Legs.add("Legs"))
        return { steps: legs.steps, shaking: Effect.map(stop.left, left => left > 0) }
      })
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Match", Node.simulation(Dummy, { players: 1 }))
        yield* Node.follow(Dummy, DummyView, { in: match })
      })
    }) {}
    const story = yield* Story.run(Browser.surface(Page, { size: [10, 10] })), seen: { readonly steps: number; readonly shaking: boolean }[] = []
    for (let beat = 1; beat <= 20; beat++) {
      yield* story.tick(1)
      seen.push((yield* story.look(DummyView, view => Effect.all({ steps: view.steps, shaking: view.shaking })))!)
    }
    // It misses the six ticks of the stop, and no others once it is there.
    expect(seen.at(-1)!.steps - seen[2]!.steps).toBe(17 - 6)
    expect(seen.filter(it => it.shaking).length).toBe(6)
  }).pipe(Effect.scoped, Effect.provide(Canvas.layer)))
})
