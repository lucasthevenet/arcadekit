/** Rules over several collections: what each query sees and when, and which passes are refused. */
import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Component, Entity, Player, Query, Resource, Scene, System, World } from "arcadekit"
import { Story } from "arcadekit/testing"
import {
  Balls, Position, Snowball, Snowballs, SnowballsLogic, Splat, Strength, Toppled, Velocity, Wall, Walls, Yard
} from "./fixtures/snowballs/snowballs.ts"

const [left, right] = [Player.Id.make("0"), Player.Id.make("1")]
const Label = Component.value("Label", Schema.String)
const Sign = Entity.make("Sign", { has: [Position, Label] })
/** A ball that nothing moves, and that may lose its velocity. */
const Ball = Entity.make("Ball", { has: [Position], can: [Velocity] })
const Brick = Entity.make("Brick", { has: [Position, Strength] })
const entities = [Ball, Brick, Sign] as const

const Places = Query.make({ read: [Position] })
const Moves = Query.make({ write: [Position] })
const Strengths = Query.make({ read: [Strength] })
const Signs = Query.make({ read: [Position, Label] })
const ball = (x: number, speed = 0) => ({ position: { x }, velocity: { x: speed } })
const wall = (x: number, left = 2) => ({ position: { x }, strength: { left } })

/** Run systems on the entities that `init` spawns. */
const simulate = (
  systems: readonly System.Any[], init: (world: World.Builder<typeof entities[number]>) => void
) => Effect.gen(function*() {
  const Test = Scene.simulation({ name: "Test", entities, systems })
  const story = yield* Story.simulate(Test.logic({ init: ({ world }) => init(world) }))
  return { tick: story.tick, checkpoint: story.checkpoint, world: () => story.world(Test)! }
})

it.effect("two balls wear down the same wall in one tick, and the ball behind them flies on", () => Effect.gen(function*() {
  const story = yield* Story.simulate(SnowballsLogic, { roster: [left, right] })
  story.raise(left, Yard.Toss({ from: "left" }))
  story.raise(right, Yard.Toss({ from: "right" }))
  story.raise(right, Yard.Toss({ from: "right" }))
  story.tick(3)
  const before = story.world(Snowballs)!
  assert.deepEqual(before.rows(Balls).map(row => row.position.x), [9, 15, 15])
  assert.equal(story.emitted.length, 0)
  story.tick()
  // A second ball that missed the first hit would leave the wall at 1. A third that missed them would be spent.
  assert.deepEqual(story.emitted.map(fact => fact.body), [new Toppled({ tick: 4 })])
  const after = story.world(Snowballs)!
  assert.deepEqual(after.rows(Places).map(row => row.entity), [before.rows(Balls)[2]!.entity])
  assert.deepEqual(before.rows(Walls).map(row => row.strength.left), [2])
  assert.equal(before.count(Balls), 3)
  story.tick(5)
  assert.equal(story.world(Snowballs)!.size, 0)
}))

it.effect("later rules see writes at once, a despawn at once and what is new once the phase is over", () => Effect.gen(function*() {
  const seen: unknown[] = []
  const look = <P extends "act" | "resolve">(name: string, phase: P, after: readonly System.Any[] = []) =>
    System.make(name, {
      phase, after, queries: { balls: Balls, walls: Strengths },
      step: ({ queries }) => {
        const balls: number[] = []
        queries.balls.forEach(({ position }) => { balls.push(position.x) })
        queries.walls.forEach(({ strength }) => { seen.push([name, strength.left, queries.balls.count, balls]) })
      }
    })
  const Scatter = System.make("Scatter", {
    phase: "act", queries: { balls: Balls, walls: Walls }, spawns: [Ball],
    step: ({ queries, spawn, despawn, detach }) => {
      queries.walls.forEach(({ strength }) => { strength.left = 7 })
      queries.balls.forEach(({ entity, position }) => {
        if (position.x === 1) despawn(entity)
        if (position.x === 2) detach(entity, Velocity)
        spawn(Ball, ball(position.x * 10))
      })
      const balls: number[] = []
      queries.balls.forEach(({ position }) => { balls.push(position.x) })
      seen.push(["itself", 7, queries.balls.count, balls])
    }
  })
  const { tick, world } = yield* simulate(
    [Scatter, look("same phase", "act", [Scatter]), look("next phase", "resolve")],
    w => {
      for (const x of [1, 2, 3]) w.spawn(Ball, ball(x))
      w.spawn(Brick, wall(0))
    }
  )
  tick()
  const later = world().rows(Balls).map(row => row.position.x)
  assert.deepEqual(later.toSorted((a, b) => a - b), [3, 10, 20, 30])
  assert.deepEqual(seen, [["itself", 7, 2, [2, 3]], ["same phase", 7, 2, [2, 3]], ["next phase", 7, 4, later]])
}))

it.effect("a write shows up at once in every query that overlaps it, whatever ran before", () => Effect.gen(function*() {
  const Edits = Query.make({ write: [Position, Label] })
  // The first rule of a tick to write a component gives it a new table. What Mark sees must not depend on that.
  const Earlier = System.make("Earlier", {
    phase: "decide", queries: { edits: Edits }, step: ({ queries }) => queries.edits.forEach(() => {})
  })
  let seen: unknown[] = []
  const Mark = System.make("Mark", {
    phase: "act", queries: { rows: Signs, signs: Signs, edits: Edits, moves: Moves },
    step: ({ queries: { rows, signs, edits, moves } }) => {
      rows.forEach(sign => {
        const { position } = sign
        signs.forEach(same => {
          edits.forEach(edit => {
            edit.position.x += 5
            edit.label += "!"
            seen.push([position.x, sign.label, same.position.x, same.label])
          })
        })
        seen.push([position.x, sign.label])
      })
      moves.chunks(({ position }) => { position.x[0]! *= 2 })
      rows.forEach(({ position, label }) => { seen.push([position.x, label]) })
      edits.forEach(({ position }) => { position.x++ })
      moves.chunks(({ position }) => { seen.push([...position.x]) })
    }
  })
  for (const systems of [[Mark], [Earlier, Mark]]) {
    seen = []
    const { tick, world } = yield* simulate(systems, w => { w.spawn(Sign, { position: { x: 1 }, label: "a" }) })
    const start = world()
    tick()
    assert.deepEqual(seen, [[6, "a!", 6, "a!"], [6, "a!"], [12, "a!"], [13]])
    assert.deepEqual(world().rows(Signs).map(({ position, label }) => [position.x, label]), [[13, "a!"]])
    assert.deepEqual(start.rows(Signs).map(({ position, label }) => [position.x, label]), [[1, "a"]])
  }
}))

it.effect("a query named twice visits the pairs of its rows", () => Effect.gen(function*() {
  const Moving = Query.make({ write: [Velocity] })
  const pairs: number[][] = []
  const Bounce = System.make("Bounce", {
    queries: { a: Moving, b: Moving },
    step: ({ queries }) => queries.a.forEach(a => {
      assert.throws(() => queries.a.forEach(() => {}), /Cannot nest a pass over the same rows/)
      queries.b.forEach(b => {
        if (b.entity.index <= a.entity.index) return
        pairs.push([a.entity.index, b.entity.index])
        const { x } = a.velocity
        a.velocity.x = b.velocity.x
        b.velocity.x = x
      })
    })
  })
  const { tick, world } = yield* simulate([Bounce], w => { for (const speed of [1, 2, 3]) w.spawn(Ball, ball(0, speed)) })
  tick()
  assert.deepEqual(pairs, [[0, 1], [0, 2], [1, 2]])
  assert.deepEqual(world().rows(Moving).map(row => row.velocity.x), [3, 2, 1])
}))

it.effect("chunks do not nest with a pass that would miss or undo a write", () => Effect.gen(function*() {
  type Pass = "forEach" | "chunks"
  const nest = (outer: Query.Query, first: Pass, inner: Query.Query, second: Pass) => Effect.gen(function*() {
    let visits = 0
    const Nest = System.make("Nest", {
      phase: "act", queries: { outer, inner },
      step: ({ queries }) => queries.outer[first](() => queries.inner[second](() => { visits++ }))
    })
    const { tick } = yield* simulate([Nest], w => { w.spawn(Ball, ball(1)); w.spawn(Brick, wall(2)) })
    return () => { tick(); return visits }
  })
  // No sign exists. The refusal follows from what the queries declare, so it does not wait for the first one.
  const SignMoves = Query.make({ write: [Position], with: [Label] })
  for (const [outer, inner] of [[Moves, Moves], [Moves, Places], [Places, Moves], [Moves, SignMoves]] as const) {
    for (const [first, second] of [["chunks", "chunks"], ["chunks", "forEach"], ["forEach", "chunks"]] as const) {
      assert.throws(yield* nest(outer, first, inner, second), /Cannot nest chunks with another pass over Position/)
    }
  }
  assert.equal((yield* nest(Moves, "forEach", Moves, "forEach"))(), 4)
  assert.equal((yield* nest(Places, "chunks", Walls, "chunks"))(), 1)
  // No entity is in both of these, whichever of them says so.
  const BallMoves = Query.make({ write: [Position], with: [Velocity] })
  const OtherMoves = Query.make({ write: [Position], without: [Velocity] })
  assert.equal((yield* nest(BallMoves, "chunks", OtherMoves, "chunks"))(), 1)
  assert.equal((yield* nest(OtherMoves, "chunks", BallMoves, "forEach"))(), 1)
}))

it.effect("rows and chunks end with their pass, and the queries end with the rule", () => Effect.gen(function*() {
  type Place = Query.Row<typeof Places>
  const kept: (() => unknown)[] = []
  const Keep = System.make("Keep", {
    phase: "act", queries: { places: Places, again: Places },
    step: ({ queries }) => {
      let [first, inner]: (Place | undefined)[] = []
      queries.places.forEach(place => {
        first = place
        assert.throws(() => Reflect.set(place.position, "x", 2), /Cannot set/)
        queries.again.forEach(row => { inner = row })
        assert.throws(() => inner!.position.x, /only valid inside/)
        assert.equal(place.position.x, 1)
      })
      assert.throws(() => first!.position.x, /only valid inside/)
      queries.places.chunks(({ entity }) => { kept.push(() => entity(0)) })
      kept.push(() => first!.position.x, () => queries.places.forEach(() => {}), () => queries.again.chunks(() => {}))
    }
  })
  const { tick } = yield* simulate([Keep], w => { w.spawn(Ball, ball(1)) })
  tick()
  assert.equal(kept.length, 4)
  for (const access of kept) assert.throws(access, /only valid/)
}))

it.effect("a throw in a nested pass undoes the tick, unless the rule catches it and goes on", () => Effect.gen(function*() {
  const hit = (name: string, recover: (error: unknown) => void) => System.make(name, {
    queries: { a: Moves, b: Moves },
    step: ({ queries }) => {
      const nested = () => queries.a.forEach(() => {
        queries.b.forEach(({ position }) => {
          if (++position.x === 3) throw new Error("simulated failure")
        })
      })
      try { nested() } catch (error) { recover(error) }
      queries.b.forEach(({ position }) => { position.x += 10 })
      queries.a.chunks(({ position }) => { position.x[0]! += 100 })
    }
  })
  const init = (w: World.Builder<typeof Ball>) => { w.spawn(Ball, ball(1)); w.spawn(Ball, ball(2)) }
  const broken = yield* simulate([hit("Broken", error => { throw error })], init)
  const saved = broken.checkpoint()
  assert.throws(() => broken.tick(), /simulated failure/)
  assert.equal(broken.checkpoint(), saved)
  const patient = yield* simulate([hit("Patient", () => {})], init)
  patient.tick()
  assert.deepEqual(patient.world().rows(Moves).map(row => row.position.x), [112, 13])
}))

it("the order of writers counts every query of a rule", () => {
  const Total = Resource.make("Total", Schema.Int, () => 0)
  const phase = "act", step = () => {}
  const Both = System.make("Both", { phase, queries: { moves: Moves, places: Places, walls: Walls }, step })
  const Named = System.make("Named", { phase, queries: { walls: Strengths, moves: Moves }, step })
  const Wear = System.make("Wear", { phase, queries: { places: Places, walls: Walls }, step })
  const Look = System.make("Look", { phase, queries: { places: Places, walls: Strengths }, step })
  const names = (...systems: readonly System.Any[]) => World.make({ entities, systems }).plan.map(step => step.name)
  assert.throws(() => names(Both, Named), /Both and Named both write Position in act, in no order/)
  assert.throws(() => names(Look, Both, Wear), /Both and Wear both write Strength in act, in no order/)
  // Reading what another rule writes puts it later, and one rule may write a component through each query.
  assert.deepEqual(names(Look, Both), ["Both", "Look"])
  assert.deepEqual(names(System.make("Twice", { phase, queries: { a: Moves, b: Moves }, step })), ["Twice"])
  // Each reads what the other writes, so somebody has to choose.
  const Eager = System.make("Eager", { phase, queries: { moves: Moves, walls: Strengths }, step })
  assert.throws(() => names(Eager, Wear), /Nothing can run first in act: Eager writes Position, which Wear reads, and Wear writes Strength, which Eager reads\. Say which/)
  assert.deepEqual(names(Eager, System.make("Late", { phase, after: [Eager], queries: { places: Places, walls: Walls }, step })), ["Eager", "Late"])
  const Add = System.make("Add", { phase, write: [Total], step })
  assert.throws(() => names(Add, System.make("Reset", { phase, write: [Total], step })), /both write Total/)
})

it.effect("a restored checkpoint goes on to visit the same rows in the same order", () => Effect.gen(function*() {
  const play = Effect.gen(function*() {
    const visits: number[][] = []
    const Trace = System.make("Trace", {
      queries: { balls: Balls, walls: Strengths }, before: [Splat],
      step: ({ queries, tick }) => queries.balls.forEach(({ entity: { index }, position }) => {
        queries.walls.forEach(({ entity, strength }) => { visits.push([tick, index, entity.index, position.x, strength.left]) })
      })
    })
    const Test = Scene.simulation({ name: "Test", entities: [Snowball, Wall], systems: [Trace, Splat], emits: [Toppled] })
    const story = yield* Story.simulate(Test.logic({
      step: $ => $.tick % 5 ? $ : $.write(world => {
        const pick = () => 1 + Math.floor($.random() * 4)
        world.spawn(Wall, wall(4 * pick()))
        for (let i = 0; i < 5; i++) world.spawn(Snowball, ball(0, pick()))
      })
    }), { seed: 3 })
    return { story, visits }
  })
  const live = yield* play
  live.story.tick(54)
  const saved = live.story.checkpoint()
  const { free } = JSON.parse(saved).nodes[0].world as { free: number[] }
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
