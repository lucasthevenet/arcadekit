/** Nodes of a game that stand still while nobody is near. */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Node2D, Node3D, Player } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Spatial2D, Spatial3D } from "arcadekit/spatial"
import { Story } from "arcadekit/testing"
import { does, everywhere, quiet, they, through } from "./everywhere.ts"

const Pad = Input.actions("Pad", { Go: Input.button(), Shout: Input.button() })

class Hero extends Node.Service<Hero>()("Hero", {
  make: Effect.gen(function*() {
    const place = yield* Node2D.place({ x: 0, y: 0 })
    yield* Spatial2D.member({ radius: 10 })
    yield* Node.connect(Input.pressed(Pad.Go), () => place.update(at => ({ ...at, x: at.x + 1000 })))
  })
}) {}
class Slime extends Node.Service<Slime>()("Slime", {
  make: Effect.fnUntraced(function*({ x, within }: { readonly x: number; readonly within: number }) {
    const place = yield* Node2D.place({ x, y: 0 }), beats = yield* Node.state(0), hits = yield* Node.state(0)
    const near = yield* Spatial2D.awakeNear(Hero, within)
    yield* Node.every("100 millis", beats.update(n => n + 1))
    yield* Node.connect(Player.anyone.pressed(Pad.Shout), () => hits.update(n => n + 1))
    yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(at => ({ ...at, y: at.y + 60 * dt }))))
    return { y: Effect.map(place.get, ({ y }) => Math.round(y)), beats: beats.get, hits: hits.get, near }
  })
}) {}
class World extends Node.Service<World>()("World", {
  make: Effect.gen(function*() {
    yield* Player.each("Heroes", Hero)
    const slimes = yield* Node.group("Slimes", Slime)
    for (const x of [0, 1000, 2000]) yield* slimes.spawn({ x, within: 100 })
    // The hero has a radius of 10, which counts.
    yield* slimes.spawn({ x: -105, within: 100 })
    yield* slimes.spawn({ x: -111, within: 100 })
    return { all: Effect.flatMap(slimes.all, all => Effect.all(all.map(it => Effect.all(it)))) }
  })
}) {}
const Game = Node.simulation(World, { input: [Pad], players: 2 })

describe("a node that goes on only near somebody", () => {
  it("stands still, hears, and goes on from where it was", () => {
    const seen = through(Game, World, [...quiet(20), does(Pad.Shout), ...quiet(9), does(Pad.Go), ...quiet(29)], root => root.all)
    const ys = (tick: number) => seen[tick - 1]!.map(({ y }) => y)
    // Before the first commit nobody knows who is near, so the first tick counts for all.
    const first = ys(2)[1]!
    expect(first).toBeLessThanOrEqual(1)
    expect(ys(20)).toEqual([19, first, first, 19, first])
    expect(seen[29]!.map(({ hits }) => hits)).toEqual([1, 1, 1, 1, 1])
    expect(seen[29]!.map(({ beats }) => beats)).toEqual([4, 0, 0, 4, 0])
    expect(seen[29]!.map(({ near }) => near)).toEqual([true, false, false, true, false])
    const left = ys(33), end = ys(60)
    expect([end[0], end[2]]).toEqual([left[0], left[2]])
    expect(end[1]! - left[1]!).toBe(27)
  })

  it("is awake near any player, and is the same after a rollback and a checkpoint at every tick", () => {
    everywhere(Game, [...quiet(6), does(Pad.Go), ...quiet(12), does(Pad.Go), ...quiet(8), does(Pad.Shout), ...quiet(3)])
    const two = through(Game, World, [
      they({ 0: [], 1: [] }), they({ 0: [], 1: [Pad.Go] }), ...Array.from({ length: 20 }, () => they({ 0: [], 1: [] }))
    ], root => root.all)
    expect(two.at(-1)!.map(({ near }) => near)).toEqual([true, true, false, true, false])
  })

  it("stops all that is below it, asked once, and multiplies with a time scale", () => {
    let asked = 0
    class Bat extends Node.Service<Bat>()("Bat", {
      make: Effect.gen(function*() {
        const x = yield* Node.state(0)
        yield* Node.process(Effect.flatMap(Node.delta, dt => (asked++, x.update(x => x + 60 * dt))))
        return { x: x.get }
      })
    }) {}
    class Cave extends Node.Service<Cave>()("Cave", {
      make: Effect.gen(function*() {
        yield* Node3D.place({ x: 0, y: 0, z: 50 })
        yield* Spatial3D.awakeNear(Lamp, 20)
        yield* Node.timeScale(0.5)
        return yield* Bat.add("Bat")
      })
    }) {}
    class Lamp extends Node.Service<Lamp>()("Lamp", {
      make: Effect.gen(function*() {
        const place = yield* Node3D.place({ x: 0, y: 0, z: 0 })
        yield* Spatial3D.member()
        yield* Node.connect(Player.anyone.pressed(Pad.Go), () => place.update(at => ({ ...at, z: 40 })))
      })
    }) {}
    class Hill extends Node.Service<Hill>()("Hill", {
      make: Effect.gen(function*() {
        yield* Lamp.add("Lamp")
        return yield* Cave.add("Cave")
      })
    }) {}
    const xs = through(Node.simulation(Hill, { input: [Pad], players: 1 }), Hill, [...quiet(30), does(Pad.Go), ...quiet(10)], bat => bat.x)
    expect(xs[29]).toBe(xs[1])
    expect(xs[40]! - xs[29]!).toBeCloseTo(5, 9)
    expect(asked).toBeLessThan(14)
  })

  it("has a turn less often further away, makes up what it skipped, and nothing of what it stood still", () => {
    class Half extends Node.Service<Half>()("Half", {
      make: Effect.gen(function*() {
        yield* Node.timeScale(0.5)
        const age = yield* Node.state(0)
        yield* Node.process(Effect.flatMap(Node.delta, dt => age.update(n => n + 60 * dt)))
        return { age: age.get }
      })
    }) {}
    const far = Array.from({ length: 40 }, (_, n) => n)
    class Foe extends Node.Service<Foe>()("Foe", {
      make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
        yield* Node2D.place({ x, y: 0 })
        yield* Spatial2D.awakeNear(Hero, [{ within: 60 }, { within: 150, every: 4 }])
        const age = yield* Node.state(0), turns = yield* Node.state(0), beats = yield* Node.state(0)
        yield* Node.every("100 millis", beats.update(n => n + 1))
        yield* Node.process(Effect.flatMap(Node.delta, dt => Effect.andThen(age.update(n => n + 60 * dt), turns.update(n => n + 1))))
        const half = (yield* Half.add("Half")).age
        return { age: Effect.map(age.get, Math.round), turns: turns.get, beats: beats.get, half: Effect.map(half, n => Math.round(n * 2)) }
      })
    }) {}
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.gen(function*() {
        const pace = yield* Node.state(1)
        yield* Node.timeScale(pace.get)
        yield* Node.connect(Player.anyone.pressed(Pad.Shout), () => pace.update(n => n === 1 ? 0 : 1))
        yield* Hero.add("Hero")
        const foes = yield* Node.group("Foes", Foe)
        for (const x of [0, 500, ...far.map(n => 100 + n)]) yield* foes.spawn({ x })
        return { all: Effect.flatMap(foes.all, all => Effect.all(all.map(it => Effect.all(it)))) }
      })
    }) {}
    const Fields = Node.simulation(Field, { input: [Pad], players: 1 })
    const script = [...quiet(41), does(Pad.Shout), ...quiet(9), does(Pad.Shout), ...quiet(20), does(Pad.Go), ...quiet(20)]
    const seen = through(Fields, Field, script, root => root.all), ages = seen.map(all => all.map(({ age }) => age))
    // They take turns, so in no tick many of them have theirs.
    for (let tick = 20; tick < 40; tick++) {
      const now = ages[tick]!, moved = far.filter(foe => now[foe + 2] !== ages[tick - 1]![foe + 2])
      expect(moved.length).toBeGreaterThan(3)
      expect(moved.length).toBeLessThan(20)
      for (const foe of far) expect(now[0]! - now[foe + 2]!).toBeLessThan(4)
    }
    for (const foe of far) expect(seen[40]![foe + 2]!.turns).toBeLessThan(14)
    // What was scaled below has gone half as far, in the same turns.
    for (const all of seen) for (const { age, half } of all) expect(half).toBe(age)
    // A pause holds in the middle of a turn, and what was skipped before it is still made up after it.
    expect(new Set(ages.slice(42, 51).map(String)).size).toBe(1)
    for (let tick = 53; tick < 71; tick++) for (const foe of far) {
      if (ages[tick]![foe + 2] !== ages[tick - 1]![foe + 2]) expect(ages[tick]![foe + 2]).toBe(ages[tick]![0])
    }
    // Nobody is near any more, so the last turn is the end, except for the time before the first commit.
    expect(ages.at(-1)).toEqual(ages.at(-10))
    expect(ages.at(-1)![1]).toBeLessThanOrEqual(1)
    everywhere(Fields, script)
  })

  it("is drawn on its way between two turns, and does not jump when it comes near", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    class Post extends Node.Service<Post>()("Post", { make: Effect.andThen(Node2D.place({ x: 0, y: 0 }), Spatial2D.member()) }) {}
    class Foe extends Node.Service<Foe>()("Foe", {
      make: Effect.gen(function*() {
        const place = yield* Node2D.place({ x: 100, y: 0 })
        yield* Spatial2D.awakeNear(Post, [{ within: 80 }, { within: 150, every: 4 }])
        yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(at => ({ ...at, x: at.x - 60 * dt }))))
      })
    }) {}
    class Road extends Node.Service<Road>()("Road", { make: Effect.andThen(Post.add("Post"), Effect.asVoid(Foe.add("Foe"))) }) {}
    class FoeView extends Node.Service<FoeView>()("FoeView", {
      make: Effect.fnUntraced(function*(_: Node.Observed<typeof Foe>) { yield* Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "red" }) })
    }) {}
    class RoadView extends Node.Service<RoadView>()("RoadView", { make: Effect.fnUntraced(function*(_: Node.Observed<typeof Road>) { yield* Node.follow(Foe, FoeView) }) }) {}
    const view = Browser.game(Node.simulation(Road, { players: 1 }), RoadView, { size: [200, 200] }), story = yield* Story.run(view)
    const at = () => JSON.stringify(story.paint(view, { alpha: 1, size: [0, 0] })).match(/"transform":\[1,0,0,0,1,0,([^,]+),0,1\],"key":"\d+","_tag":"Group","children":\[\{"x":0/)?.[1]
    const steps: number[] = []
    let last = NaN
    for (let tick = 0; tick < 40; tick++) {
      yield* story.tick(1)
      const now = Number(at())
      if (tick > 4) steps.push(last - now)
      last = now
    }
    for (const step of steps) {
      expect(step).toBeGreaterThan(0.8)
      expect(step).toBeLessThan(2.8)
    }
  }).pipe(Effect.provide([Canvas.layer, Input.layer()]))) as Effect.Effect<void>))

  it("says what is wrong", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    class Page extends Node.Service<Page>()("Page", { make: Effect.asVoid(Spatial2D.awakeNear(Hero, 5)) }) {}
    const why = yield* Effect.sandbox(Story.run(Browser.surface(Page, { size: [10, 10] }))).pipe(Effect.flip)
    expect(String(why)).toMatch(/Draw2D\.reach/)
  }).pipe(Effect.provide([Canvas.layer, Input.layer()]))) as Effect.Effect<void>))
})
