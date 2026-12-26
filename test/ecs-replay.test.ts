import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { type Context, Effect, Option, Random, Schema } from "effect"
import { Node, Player, Session } from "arcadekit"
import { Component, Entity, Field, Phase, Prefab, Query, Resource, System, World } from "arcadekit/ecs"
import { Story } from "arcadekit/testing"
import { type Couriers, CouriersGame, Movers, Orders } from "./fixtures/couriers/couriers.ts"

const you = Player.Id.make("0")
const Point = Component.struct("Point", { x: Field.i32(), y: Field.f64() })
const Score = Component.value("Score", Schema.NumberFromString)
const Scout = Prefab.make("Scout", { point: Point, score: Score })
const Rounds = Resource.make("Rounds", Schema.NumberFromString, () => 0)
const All = Query.make({ read: { score: Score, point: Point } })
const Scatter = System.define("Scatter", {
  phase: Phase.motion, query: Query.make({ write: { p: Point } }), write: { rounds: Rounds }
}).make(({ rows, resources, random }) => {
  rows.forEach(({ p }) => { p.x++; p.y = random() })
  resources.rounds++
})
const world = World.define({ components: [Point, Score], resources: [Rounds], systems: [Scatter] })
/** Five scouts in this world. The node lets two of them go, and sends for two more later. */
const scouts = (plan: typeof world) => Node.simulation(Node.Service<{ readonly Scouts: true }>()("Scouts", {
  make: Effect.fnUntraced(function*() {
    const field = yield* World.add("Field", plan, world => {
      for (let i = 0; i < 5; i++) world.spawn(Scout, { point: { x: i, y: i }, score: i + 2 })
    })
    const ticks = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      yield* ticks.update(n => n + 1)
      const tick = yield* ticks.get
      if (tick === 1) {
        yield* field.change(world => {
          const rows = world.rows(All)
          world.despawn(rows[3]!.entity)
          world.despawn(rows[1]!.entity)
        })
      }
      if (tick !== 2 && tick !== 3) return
      const y = yield* Random.next
      yield* field.change(world => void world.spawn(Scout, { point: { x: 10, y }, score: 10 }))
    }))
    return field.view
  })
}))
const Game = scouts(world)
const course = (couriers: Context.Service.Shape<typeof Couriers>) => couriers.course

it.effect("a checkpoint preserves slot reuse order, codecs, resources, random draws and subsequent motion", () => Effect.gen(function*() {
  const live = yield* Story.simulate(Game, { seed: 43 })
  const start = live.read(view => view)
  live.tick()
  const save = live.checkpoint()
  const saved = JSON.parse(save).tree.root.children[0].cells[0]
  assert.deepEqual(saved.free, [3, 1])
  assert.deepEqual(saved.resources, ["1"])
  assert.deepEqual(saved.rows[1], [[0, "2"], [2, "4"], [4, "6"]])
  const copy = yield* Story.simulate(Game)
  copy.restore(save)
  const first = live.read(view => view).rows(All)[0]!.entity
  assert.equal(copy.read(view => view).has(first), false)
  const resolved = Option.getOrThrow(copy.read(view => view).resolve(Entity.ref(first)))
  assert.equal(Option.getOrThrow(copy.read(view => view).get(resolved, Score)), 2)
  for (let t = 2; t <= 60; t++) {
    live.tick()
    copy.tick()
    assert.equal(copy.checkpoint(), live.checkpoint())
    const now = copy.read(view => view)
    assert.equal(now.resource(Rounds), t)
    if (t === 2) assert.deepEqual(Entity.ref(now.rows(All)[1]!.entity), { index: 1, generation: 2 })
    if (t === 3) assert.deepEqual(Entity.ref(now.rows(All)[3]!.entity), { index: 3, generation: 2 })
  }
  assert.equal(start.rows(All)[0]!.point.x, 0)
}))

it.effect("restore rejects malformed rows, slot references, unknown keys and incompatible plans", () => Effect.gen(function*() {
  const story = yield* Story.simulate(Game)
  story.tick()
  const save = story.checkpoint()
  const base = JSON.parse(save)
  const { root } = base.tree, [field] = root.children
  for (const changes of [
    { free: [1, 1] }, { free: [3, 7] }, { generations: [0] }, { extra: true },
    { resources: [1] }, { layout: [] }, { rows: [] },
    { rows: [[[1, { x: 10, y: 5 }]], []] },
    { rows: [[[0, { x: 0.1, y: 5 }]], []] },
    { rows: [[[0, { x: 10, y: 5, extra: 2 }]], []] },
    { rows: [[], [[0, "1"], [0, "2"]]] }
  ]) {
    const children = [{ ...field, cells: [{ ...field.cells[0], ...changes }] }]
    const raw = JSON.stringify({ ...base, tree: { ...base.tree, root: { ...root, children } } })
    assert.throws(() => story.restore(raw), Session.InvalidCheckpoint, JSON.stringify(changes))
  }
  const changed = yield* Story.simulate(scouts(World.define({
    version: 2, components: [Point, Score], resources: [Rounds], systems: [Scatter]
  })))
  assert.throws(() => changed.restore(save), Session.InvalidCheckpoint)
  const plain = yield* Story.simulate(Node.simulation(Node.Service<{ readonly Plain: true }>()("Scouts", { make: () => Effect.void })))
  assert.throws(() => plain.restore(save), Session.InvalidCheckpoint)
  assert.throws(() => story.restore(plain.checkpoint()), Session.InvalidCheckpoint)
  assert.equal(story.checkpoint(), save)
}))

it.effect("branching from the same state shares no writes, commands or cached query results", () => Effect.gen(function*() {
  const open = () => Story.simulate(CouriersGame, { props: { distance: 12 }, roster: [you] })
  const base = yield* open()
  const branch = (speed: number) => Effect.gen(function*() {
    const story = yield* open()
    story.restore(base.checkpoint())
    story.press(you, Orders.Dispatch({ speed, parcel: "box" }))
    return story
  })
  const a = yield* branch(3)
  const b = yield* branch(8)
  assert.equal(base.read(course).count(Movers), 0)
  assert.equal(a.read(course).rows(Movers)[0]!.p.x, 3)
  assert.equal(b.read(course).rows(Movers)[0]!.p.x, 8)
  assert.equal((yield* branch(3)).checkpoint(), a.checkpoint())
  assert.equal(b.read(course).has(a.read(course).rows(Movers)[0]!.entity), false)
}))
