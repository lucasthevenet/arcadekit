import { strict as assert } from "node:assert"
import { test } from "vitest"
import { Effect, Option, Schema } from "effect"
import { Scene, Tick } from "arcadekit"
import { Component, Entity, Field, Phase, Prefab, Query, Resource, System, World } from "arcadekit/ecs"
import { Couriers, Dispatch, Movers } from "../examples/couriers/couriers.ts"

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
const blank = { name: "Scouts", clock: Tick.fixed(60), model: Schema.Struct({}) }
const scouts = Scene.define({ ...blank, world }).logic({
  init({ world }) {
    for (let i = 0; i < 5; i++) world.spawn(Scout, { point: { x: i, y: i }, score: i + 2 })
    return {}
  },
  step($) {
    const rows = $.world.rows(All)
    if ($.tick === 1) {
      $.world.despawn(rows[3]!.entity)
      $.world.despawn(rows[1]!.entity)
    }
    if ($.tick === 2 || $.tick === 3) {
      $.world.spawn(Scout, { point: { x: 10, y: $.random() }, score: 10 })
    }
    return $.model
  }
})

test("a checkpoint preserves slot reuse order, codecs, resources, random draws and subsequent motion", () => {
  const a = scouts.initial({}, { seed: 43 })
  let live = scouts.step(a).state
  const save = scouts.checkpoint(live)
  const json = JSON.parse(save)
  assert.deepEqual(json.world.free, [3, 1])
  assert.deepEqual(json.world.resources, ["1"])
  assert.deepEqual(json.world.rows[1], [[0, "2"], [2, "4"], [4, "6"]])
  let restored = Effect.runSync(scouts.restore(save))
  const first = live.world.rows(All)[0]!.entity
  assert.equal(restored.world.has(first), false)
  const resolved = Option.getOrThrow(restored.world.resolve(Entity.ref(first)))
  assert.equal(Option.getOrThrow(restored.world.get(resolved, Score)), 2)
  for (let t = 2; t <= 60; t++) {
    live = scouts.step(live).state
    restored = scouts.step(restored).state
    assert.equal(scouts.checkpoint(restored), scouts.checkpoint(live))
    assert.equal(restored.world.resource(Rounds), t)
    if (t === 2) assert.deepEqual(Entity.ref(restored.world.rows(All)[1]!.entity), { index: 1, generation: 2 })
    if (t === 3) assert.deepEqual(Entity.ref(restored.world.rows(All)[3]!.entity), { index: 3, generation: 2 })
  }
  assert.equal(a.world.rows(All)[0]!.point.x, 0)
})

test("restore rejects malformed rows, slot references, unknown keys and incompatible plans", () => {
  const save = scouts.checkpoint(scouts.step(scouts.initial({})).state)
  const base = JSON.parse(save)
  for (const changes of [
    { free: [1, 1] }, { free: [3, 7] }, { generations: [0] }, { extra: true },
    { resources: [1] }, { layout: [] }, { rows: [] },
    { rows: [[[1, { x: 10, y: 5 }]], []] },
    { rows: [[[0, { x: 0.1, y: 5 }]], []] },
    { rows: [[[0, { x: 10, y: 5, extra: 2 }]], []] },
    { rows: [[], [[0, "1"], [0, "2"]]] }
  ]) {
    const raw = JSON.stringify({ ...base, world: { ...base.world, ...changes } })
    assert.ok(Effect.runSync(Effect.flip(scouts.restore(raw))) instanceof Scene.InvalidCheckpoint)
  }
  const changed = Scene.define({ ...blank, world: World.define({
    version: 2, components: [Point, Score], resources: [Rounds], systems: [Scatter]
  }) }).logic({ init: () => ({}) })
  assert.ok(Effect.runSync(Effect.flip(changed.restore(save))) instanceof Scene.InvalidCheckpoint)
  const plain = Scene.define(blank).logic({ init: () => ({}) })
  assert.ok(Effect.runSync(Effect.flip(plain.restore(save))) instanceof Scene.InvalidCheckpoint)
  assert.ok(Effect.runSync(Effect.flip(scouts.restore(plain.checkpoint(plain.initial({}))))) instanceof Scene.InvalidCheckpoint)
})

test("branching from the same state shares no writes, commands or cached query results", () => {
  const base = Couriers.initial({})
  const branch = (speed: number) =>
    Couriers.step(base, { messages: [new Dispatch({ speed, parcel: "box" })] }).state
  const a = branch(3)
  const b = branch(8)
  assert.equal(base.world.count(Movers), 0)
  assert.equal(a.world.rows(Movers)[0]!.p.x, 3)
  assert.equal(b.world.rows(Movers)[0]!.p.x, 8)
  assert.equal(Couriers.checkpoint(branch(3)), Couriers.checkpoint(a))
  assert.equal(b.world.has(a.world.rows(Movers)[0]!.entity), false)
})
