import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Entity, Input, Player, Query, Resource, Scene, System, World } from "arcadekit"
import { Story } from "arcadekit/testing"
import {
  Cargo, Courier, Couriers, CouriersLogic, Delivered, Dispatched, FinishLine,
  Frozen, InvalidSpeed, Movers, Orders, Packages, Position, RecordDelivery, Velocity
} from "./fixtures/couriers/couriers.ts"

const you = Player.Id.make("0")
const Course = World.make({ entities: [Courier] })
const payload = (x = 0) => ({ position: { x, y: 8 }, velocity: { x: 1, y: -1 }, cargo: { parcel: "box" } })
const order = Orders.Dispatch({ parcel: "a", speed: 3 })

it.effect("the scene spawns before motion, and what an entity tells drives the model", () => Effect.gen(function*() {
  const story = yield* Story.simulate(CouriersLogic, { props: { distance: 12 }, roster: [you] })
  const run = (ticks = 1) => {
    const before = story.emitted.length
    story.tick(ticks)
    return story.emitted.slice(before).map(fact => fact.body)
  }
  story.raise(you, Orders.Dispatch({ parcel: "a", speed: 0 }))
  assert.deepEqual(run(), [new InvalidSpeed()])
  assert.equal(story.world(Couriers)!.size, 0)
  story.raise(you, order)
  assert.deepEqual(run(), [new Dispatched({ parcel: "a", speed: 3 })])
  const [parcel] = story.world(Couriers)!.rows(Packages)
  assert.equal(parcel!.position.x, 3)
  assert.deepEqual(run(3), [new Delivered({ parcel: "a", tick: 5 })])
  assert.deepEqual(story.model(Couriers), { delivered: 1 })
  assert.equal(story.world(Couriers)!.size, 0)
  assert.equal(parcel!.position.x, 3)
  assert.ok(Object.isFrozen(parcel!.cargo))
}))

it.effect("what an entity tells can route a game, and a replacement owns a fresh world", () => Effect.gen(function*() {
  const Pad = Input.actions("Delivery", { Again: Input.button() })
  const Done = Scene.simulation({ name: "Done", props: Schema.Struct({ parcel: Schema.String }) })
  const DoneLogic = Done.logic({})
  const Delivery = Scene.simulation({
    name: "Delivery", input: Pad, model: Schema.Struct({ parcel: Schema.NullOr(Schema.String) })
  })
  const story = yield* Story.simulate(Delivery.logic({
    uses: [Scene.optional(Couriers)],
    children: ({ model }) => ({
      couriers: model.parcel === null && Scene.child(CouriersLogic, { props: { distance: 12 } }),
      done: model.parcel !== null && Scene.child(DoneLogic, { props: { parcel: model.parcel } })
    }),
    init: () => ({ parcel: null }),
    on: { Again: $ => $.set({ parcel: null }), Couriers: { Delivered: ($, { parcel }) => $.set({ parcel }) } }
  }), { roster: [you] })
  story.press(you, order)
  story.tick(3)
  assert.deepEqual(story.model(Delivery), { parcel: "a" })
  assert.equal(story.world(Couriers), undefined)
  assert.ok(story.model(Done))
  story.press(you, Pad.Again)
  assert.equal(story.world(Couriers)!.size, 0)
  story.press(you, order)
  assert.equal(story.world(Couriers)!.size, 1)
}))

it("an id is data, safe across generations and good in every snapshot", () => {
  const start = Course.initial(w => { w.spawn(Courier, payload()) })
  const a = start.rows(Movers)[0]!.entity
  assert.deepEqual(a, { index: 0, generation: a.generation })
  const hidden = Course.edit(start, w => {
    w.attach(a, Frozen)
    w.set(a, Position, { x: 55 })
    // What comes and goes is there once the edit is over. A field is set at once.
    assert.equal(w.count(Movers), 1)
    assert.equal(w.get(a, Position)!.x, 55)
  })
  assert.equal(hidden.count(Movers), 0)
  assert.equal(hidden.count(Query.make({ with: [Frozen] })), 1)
  assert.deepEqual(start.get(a, Position), { x: 0, y: 8 })
  assert.deepEqual(hidden.get(a, Position), { x: 55, y: 8 })
  assert.equal(start.count(Movers), 1)
  const active = Course.edit(hidden, w => { w.detach(a, Frozen) })
  assert.equal(active.count(Movers), 1)
  const gone = Course.edit(active, w => { w.despawn(a) })
  const next = Course.edit(gone, w => {
    const pending = w.spawn(Courier, payload(6))
    assert.equal(w.has(pending), false)
    assert.equal(w.size, 0)
  })
  const b = next.rows(Movers)[0]!.entity
  assert.equal(b.index, a.index)
  assert.equal(b.generation, a.generation + 1)
  assert.ok(!Entity.same(a, b))
  assert.equal(next.has(a), false)
  assert.equal(next.get(a, Position), undefined)
  // Two rules may both be done with an entity, so removing what is gone does nothing.
  assert.equal(Course.edit(next, w => { w.despawn(a) }).size, 1)
  assert.throws(() => Course.edit(next, w => { w.set(a, Position, { x: 1 }) }), /has no Position/)
  const changes = World.diff(active, next, Movers)
  assert.deepEqual(changes.added.map(r => r.entity), [b])
  assert.deepEqual(changes.removed.map(r => r.entity), [a])
  assert.equal(changes.changed.length, 0)
  assert.equal(World.diff(start, active, Movers).changed[0]!.position.x, 55)
  assert.equal(World.diff(start, start, Movers).changed.length, 0)
})

it.effect("parts come and go at the end of a phase, and later phases see it", () => Effect.gen(function*() {
  const observed: number[] = []
  const Active = Query.make({ with: [Position, Velocity], without: [Frozen] })
  const Mark = System.make("Mark", {
    phase: "decide", queries: { active: Active },
    step: ({ queries, attach }) => queries.active.forEach(({ entity }) => { attach(entity, Frozen) })
  })
  const Check = System.make("Check", {
    phase: "decide", queries: { active: Active }, step: ({ queries }) => { observed.push(queries.active.count) }
  })
  const Test = Scene.simulation({ name: "Test", entities: [Courier], systems: [Mark, Check], emits: [RecordDelivery] })
  const story = yield* Story.simulate(Test.logic({
    init: ({ world }) => { world.spawn(Courier, payload()) },
    step($) { observed.push($.world.count(Movers)); return $ }
  }))
  story.tick()
  assert.deepEqual(observed, [1, 0])
  assert.equal(story.world(Test)!.rows(Packages)[0]!.position.x, 0)
  assert.equal(story.world(Test)!.count(Movers), 0)
}))

it.effect("resources, whole values, input, frequency and order are explicit", () => Effect.gen(function*() {
  const Total = Resource.make("Total", Schema.Int, () => 0)
  const Pad = Input.actions("Ecs", { Boost: Input.button([Input.key("Space")]) })
  const Count = System.make("Count", {
    phase: "act", input: { Boost: Pad.Boost }, write: [Total], read: [FinishLine],
    step: $ => { $.total += $.input.Boost ? $.finishLine : 1 }
  })
  const Multiply = System.make("Multiply", {
    phase: "act", after: [Count], every: 2, write: [Total], queries: { all: { write: [Cargo] } },
    step: $ => {
      $.total *= 2
      if ($.tick <= 2) $.queries.all.forEach(row => { row.cargo = { parcel: row.cargo.parcel + "!" } })
    }
  })
  const members = { entities: [Courier], systems: [Multiply, Count] } as const
  assert.deepEqual(World.make(members).plan.map(step => step.name), ["Drift", "Count", "Multiply", "Delivery"])
  const Test = Scene.simulation({ name: "Test", ...members, emits: [RecordDelivery] })
  const story = yield* Story.simulate(Test.logic({
    init: ({ world }) => { world.spawn(Courier, payload()) }
  }), { roster: [you] })
  story.hold(you, Pad.Boost, true)
  story.tick()
  const first = story.world(Test)!
  assert.equal(first.resource(Total), 12)
  story.hold(you, Pad.Boost, false)
  story.tick()
  assert.equal(story.world(Test)!.resource(Total), 26)
  story.tick(2)
  const fourth = story.world(Test)!
  assert.equal(fourth.resource(Total), 56)
  assert.equal(first.rows(Packages)[0]!.cargo.parcel, "box")
  assert.equal(fourth.rows(Packages)[0]!.cargo.parcel, "box!")
}))
