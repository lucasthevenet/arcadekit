/** Systems with several queries: what each query sees and when, and which declarations are refused. */
import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Duration, Effect, Random, Schema } from "effect"
import { Node, Player } from "arcadekit"
import { Component, Phase, Prefab, Query, Resource, System, World } from "arcadekit/ecs"
import { Story } from "arcadekit/testing"
import {
  Balls, Collapse, Fly, Position, Snowball, SnowballsGame, Splat, Strength, Toppled, Velocity, Wall, Walls, Yard
} from "./fixtures/snowballs/snowballs.ts"

const [left, right] = [Player.Id.make("0"), Player.Id.make("1")]
const Label = Component.value("Label", Schema.String)
const Sign = Prefab.make("Sign", { at: Position, label: Label })
const components = [Position, Velocity, Strength, Label] as const
type Registered = typeof components[number]

const Places = Query.make({ read: { at: Position } })
const Moves = Query.make({ write: { at: Position } })
const Strengths = Query.make({ read: { strength: Strength } })
const Signs = Query.make({ read: { at: Position, label: Label } })
const ball = (x: number, speed = 0) => ({ at: { x }, velocity: { x: speed } })
const wall = (x: number, left = 2) => ({ at: { x }, strength: { left } })

/** Run systems on the entities that `setup` spawns. */
const simulate = (
  systems: readonly System.System<System.Spec<Registered, never, never>>[],
  setup: (world: World.Writer<Registered, never>) => undefined
) => Effect.gen(function*() {
  const world = World.define({ components, systems })
  const Test = Node.Service<{ readonly Test: true }>()("Test", {
    make: () => Effect.map(World.add("World", world, setup), held => held.view)
  })
  const story = yield* Story.simulate(Node.simulation(Test))
  return { tick: story.tick, checkpoint: story.checkpoint, world: () => story.read(view => view) }
})

it.effect("two balls wear down the same wall in one tick, and the ball behind them flies on", () => Effect.gen(function*() {
  const story = yield* Story.simulate(SnowballsGame, { roster: [left, right] })
  const world = () => story.read(({ battle }) => battle)
  story.raise(left, Yard.Toss({ from: "left" }))
  story.raise(right, Yard.Toss({ from: "right" }))
  story.raise(right, Yard.Toss({ from: "right" }))
  story.tick(3)
  const before = world()
  assert.deepEqual(before.rows(Balls).map(row => row.at.x), [9, 15, 15])
  assert.equal(story.emitted.length, 0)
  story.tick()
  // A second ball that missed the first hit would leave the wall at 1. A third that missed them would be spent.
  assert.deepEqual(story.emitted.map(fact => fact.message), [new Toppled({ tick: 4 })])
  const after = world()
  assert.deepEqual(after.rows(Places).map(row => row.entity), [before.rows(Balls)[2]!.entity])
  assert.deepEqual(before.rows(Walls).map(row => row.strength.left), [2])
  assert.equal(before.count(Balls), 3)
  story.tick(5)
  assert.equal(world().size, 0)
}))

it.effect("later systems see writes at once and structural changes once the phase is over", () => Effect.gen(function*() {
  const seen: unknown[] = []
  const look = (name: string, phase: Phase.Phase) =>
    System.define(name, { phase, queries: { balls: Balls, walls: Strengths } }).make(({ queries }) => {
      const balls: number[] = []
      queries.balls.forEach(({ at }) => { balls.push(at.x) })
      queries.walls.forEach(({ strength }) => { seen.push([name, strength.left, queries.balls.count, balls]) })
    })
  const Scatter = System.define("Scatter", {
    phase: Phase.contacts, queries: { balls: Balls, walls: Walls }, commands: true
  }).make(({ queries, spawn, despawn, detach }) => {
    queries.walls.forEach(({ strength }) => { strength.left = 7 })
    queries.balls.forEach(({ entity, at }) => {
      if (at.x === 1) despawn(entity)
      if (at.x === 2) detach(entity, Velocity)
      spawn(Snowball, ball(at.x * 10))
    })
    const balls: number[] = []
    queries.balls.forEach(({ at }) => { balls.push(at.x) })
    seen.push(["itself", 7, queries.balls.count, balls])
  })
  const { tick, world } = yield* simulate(
    [Scatter, look("same phase", Phase.contacts).pipe(System.after(Scatter)), look("next phase", Phase.gameplay)],
    w => {
      for (const x of [1, 2, 3]) w.spawn(Snowball, ball(x))
      w.spawn(Wall, wall(0))
    }
  )
  tick()
  const later = world().rows(Balls).map(row => row.at.x)
  assert.deepEqual(later.toSorted((a, b) => a - b), [3, 10, 20, 30])
  assert.deepEqual(seen, [["itself", 7, 3, [1, 2, 3]], ["same phase", 7, 3, [1, 2, 3]], ["next phase", 7, 4, later]])
}))

it.effect("a write shows up at once in every query that overlaps it, whatever ran before", () => Effect.gen(function*() {
  const Edits = Query.make({ write: { at: Position, label: Label } })
  // The first system of a tick to write a component gives it a new table. What Mark sees must not depend on that.
  const Earlier = System.define("Earlier", { phase: Phase.intent, query: Edits }).make(({ rows }) => { rows.forEach(() => {}) })
  let seen: unknown[] = []
  const Mark = System.define("Mark", {
    phase: Phase.motion, query: Signs, queries: { signs: Signs, edits: Edits, moves: Moves }
  }).make(({ rows, queries: { signs, edits, moves } }) => {
    rows.forEach(sign => {
      const { at } = sign
      signs.forEach(same => {
        edits.forEach(edit => {
          edit.at.x += 5
          edit.label += "!"
          seen.push([at.x, sign.label, same.at.x, same.label])
        })
      })
      seen.push([at.x, sign.label])
    })
    moves.chunks(({ at }) => { at.x[0]! *= 2 })
    rows.forEach(({ at, label }) => { seen.push([at.x, label]) })
    edits.forEach(({ at }) => { at.x++ })
    moves.chunks(({ at }) => { seen.push([...at.x]) })
  })
  for (const systems of [[Mark], [Earlier, Mark]]) {
    seen = []
    const { tick, world } = yield* simulate(systems, w => { w.spawn(Sign, { at: { x: 1 }, label: "a" }) })
    const start = world()
    tick()
    assert.deepEqual(seen, [[6, "a!", 6, "a!"], [6, "a!"], [12, "a!"], [13]])
    assert.deepEqual(world().rows(Signs).map(({ at, label }) => [at.x, label]), [[13, "a!"]])
    assert.deepEqual(start.rows(Signs).map(({ at, label }) => [at.x, label]), [[1, "a"]])
  }
}))

it.effect("a query named twice visits the pairs of its rows", () => Effect.gen(function*() {
  const Moving = Query.make({ write: { velocity: Velocity } })
  const pairs: number[][] = []
  const Bounce = System.define("Bounce", { phase: Phase.contacts, queries: { a: Moving, b: Moving } }).make(({ queries }) => {
    queries.a.forEach(a => {
      assert.throws(() => queries.a.forEach(() => {}), /Cannot nest iteration over the same borrowed rows/)
      queries.b.forEach(b => {
        if (b.entity.index <= a.entity.index) return
        pairs.push([a.entity.index, b.entity.index])
        const { x } = a.velocity
        a.velocity.x = b.velocity.x
        b.velocity.x = x
      })
    })
  })
  const { tick, world } = yield* simulate([Bounce], w => { for (const speed of [1, 2, 3]) w.spawn(Snowball, ball(0, speed)) })
  tick()
  assert.deepEqual(pairs, [[0, 1], [0, 2], [1, 2]])
  assert.deepEqual(world().rows(Moving).map(row => row.velocity.x), [3, 2, 1])
}))

it.effect("chunks do not nest with a pass that would miss or undo a write", () => Effect.gen(function*() {
  type Packed = Prefab.Layout<typeof Position | typeof Strength>
  type Pass = "forEach" | "chunks"
  type Packs = Query.Query<Packed, Packed, Registered>
  const nest = (outer: Packs, first: Pass, inner: Packs, second: Pass) => Effect.gen(function*() {
    let visits = 0
    const Nest = System.define("Nest", { phase: Phase.motion, queries: { outer, inner } }).make(({ queries }) => {
      queries.outer[first](() => { queries.inner[second](() => { visits++ }) })
    })
    const { tick } = yield* simulate([Nest], w => { w.spawn(Snowball, ball(1)); w.spawn(Wall, wall(2)) })
    return () => { tick(); return visits }
  })
  // No sign exists. The refusal follows from what the queries declare, so it does not wait for the first one.
  const SignMoves = Query.make({ write: { at: Position }, with: [Label] })
  for (const [outer, inner] of [[Moves, Moves], [Moves, Places], [Places, Moves], [Moves, SignMoves]] as const) {
    for (const [first, second] of [["chunks", "chunks"], ["chunks", "forEach"], ["forEach", "chunks"]] as const) {
      assert.throws(yield* nest(outer, first, inner, second), /Cannot nest chunks with another pass over Position/)
    }
  }
  assert.equal((yield* nest(Moves, "forEach", Moves, "forEach"))(), 4)
  assert.equal((yield* nest(Places, "chunks", Walls, "chunks"))(), 1)
  // No entity is in both of these, whichever of them says so.
  const BallMoves = Query.make({ write: { at: Position }, with: [Velocity] })
  const OtherMoves = Query.make({ write: { at: Position }, without: [Velocity] })
  assert.equal((yield* nest(BallMoves, "chunks", OtherMoves, "chunks"))(), 1)
  assert.equal((yield* nest(OtherMoves, "chunks", BallMoves, "forEach"))(), 1)
}))

it.effect("rows and chunks of named queries end with their pass, and the queries end with the system", () => Effect.gen(function*() {
  type Place = Query.Row<typeof Places>
  const kept: (() => unknown)[] = []
  const Keep = System.define("Keep", { phase: Phase.motion, queries: { places: Places, again: Places } }).make(({ queries }) => {
    let [first, inner]: (Place | undefined)[] = []
    queries.places.forEach(place => {
      first = place
      assert.throws(() => Reflect.set(place.at, "x", 2), /read-only/)
      queries.again.forEach(row => { inner = row })
      assert.throws(() => inner!.at.x, /row has expired/)
      assert.equal(place.at.x, 1)
    })
    // A later pass does not bring back a row of an earlier one.
    queries.places.forEach(() => { assert.throws(() => first!.at.x, /row has expired/) })
    queries.places.chunks(({ entity }) => { kept.push(() => entity(0)) })
    kept.push(() => first!.entity, () => queries.places.forEach(() => {}), () => queries.again.chunks(() => {}))
  })
  const { tick } = yield* simulate([Keep], w => { w.spawn(Snowball, ball(1)) })
  tick()
  assert.equal(kept.length, 4)
  for (const access of kept) assert.throws(access, /expired/)
}))

it.effect("a throw in a nested pass undoes the tick, unless the system catches it and goes on", () => Effect.gen(function*() {
  const hit = (name: string, recover: (error: unknown) => void) =>
    System.define(name, { phase: Phase.contacts, queries: { a: Moves, b: Moves } }).make(({ queries }) => {
      const nested = () => queries.a.forEach(() => {
        queries.b.forEach(({ at }) => {
          if (++at.x === 3) throw new Error("simulated failure")
        })
      })
      try { nested() } catch (error) { recover(error) }
      queries.b.forEach(({ at }) => { at.x += 10 })
      queries.a.chunks(({ at }) => { at.x[0]! += 100 })
    })
  const setup = (w: World.Writer<Registered, never>): undefined => { w.spawn(Snowball, ball(1)); w.spawn(Snowball, ball(2)) }
  const broken = yield* simulate([hit("Broken", error => { throw error })], setup)
  const saved = broken.checkpoint()
  assert.throws(() => broken.tick(), /simulated failure/)
  assert.equal(broken.checkpoint(), saved)
  const patient = yield* simulate([hit("Patient", () => {})], setup)
  patient.tick()
  assert.deepEqual(patient.world().rows(Moves).map(row => row.at.x), [112, 13])
}))

it("the order of writers counts every query of a system", () => {
  const Total = Resource.make("Total", Schema.Int, () => 0)
  const system = <const S extends Omit<System.Spec, "phase">>(name: string, spec: S) =>
    System.define(name, { phase: Phase.motion, ...spec }).make(() => {})
  const Both = system("Both", { query: Moves, queries: { places: Places, walls: Walls } })
  const Named = system("Named", { queries: { walls: Strengths, moves: Moves } })
  const Single = system("Single", { query: Moves })
  const Look = system("Look", { query: Places, queries: { walls: Strengths } })
  const Wear = system("Wear", { queries: { places: Places, walls: Walls } })
  assert.throws(() => System.plan([Both, Named]), /Unordered writes to Position by Both and Named/)
  assert.throws(() => System.plan([Single, Both]), /Unordered writes to Position by Single and Both/)
  assert.throws(() => System.plan([Look, Both, Wear]), /Unordered writes to Strength by Both and Wear/)
  const names = (...systems: System.System[]) => System.plan(systems).map(({ name }) => name)
  assert.deepEqual(names(Both.pipe(System.after(Look)), Named, Look.pipe(System.after(Named))), ["Named", "Look", "Both"])
  assert.deepEqual(names(...System.group(Named, Both, Single)), ["Named", "Both", "Single"])
  // Reading what another system writes takes no order, nor does one system that writes a component through each query.
  assert.deepEqual(names(Both, Look), ["Both", "Look"])
  assert.deepEqual(names(system("Twice", { query: Moves, queries: { a: Moves, b: Moves } })), ["Twice"])
  const Add = system("Add", { queries: { places: Places }, write: { total: Total } })
  assert.throws(() => names(Add, system("Reset", { write: { total: Total } })), /Unordered writes to Total by Add and Reset/)
  for (const query of [Strengths, Query.make({ with: [Strength] }), Query.make({ without: [Strength] })]) {
    const Lost = system("Lost", { query: Places, queries: { places: Places, query } })
    assert.throws(() => World.define({ components: [Position], systems: [Lost as never] }), /Unregistered component Strength in Lost/)
  }
})

it.effect("a restored checkpoint goes on to visit the same rows in the same order", () => Effect.gen(function*() {
  const play = Effect.gen(function*() {
    const visits: number[][] = []
    const Trace = System.define("Trace", { phase: Phase.contacts, queries: { balls: Balls, walls: Strengths } })
      .make(({ queries, tick }) => {
        queries.balls.forEach(({ entity: { index }, at }) => {
          queries.walls.forEach(({ entity, strength }) => { visits.push([tick, index, entity.index, at.x, strength.left]) })
        })
      })
    const Yard = World.define({ components, systems: [Fly, Trace, Splat, Collapse] })
    const Test = Node.Service<{ readonly Test: true }>()("Test", {
      make: Effect.fnUntraced(function*() {
        const world = yield* World.add("World", Yard)
        const pick = Random.nextIntBetween(1, 5)
        yield* Node.every(Duration.seconds(1 / 12), Effect.gen(function*() {
          const at = 4 * (yield* pick), speeds = yield* Effect.replicateEffect(pick, 5)
          yield* world.change(world => {
            world.spawn(Wall, wall(at))
            for (const speed of speeds) world.spawn(Snowball, ball(0, speed))
          })
        }))
      })
    })
    const story = yield* Story.simulate(Node.simulation(Test, { emits: [Toppled] }), { seed: 3 })
    return { story, visits }
  })
  const live = yield* play
  live.story.tick(54)
  const saved = live.story.checkpoint()
  const { free } = JSON.parse(saved).tree.root.children[0].cells[0] as { free: number[] }
  assert.notDeepEqual(free, free.toSorted((a, b) => a - b), "the next spawns must reuse slots out of order")
  // The other story has a past of its own, which must leave no trace.
  const copy = yield* play
  copy.story.tick(9)
  copy.story.restore(saved)
  for (const { visits } of [live, copy]) visits.length = 0
  for (let tick = 0; tick < 50; tick++) {
    live.story.tick()
    copy.story.tick()
    assert.equal(copy.story.checkpoint(), live.story.checkpoint())
  }
  assert.deepEqual(copy.visits, live.visits)
  assert.ok(live.visits.length > 200, `${live.visits.length}`)
  assert.deepEqual(live.visits, live.visits.toSorted(([t1, a1, b1], [t2, a2, b2]) => t1! - t2! || a1! - a2! || b1! - b2!))
}))
