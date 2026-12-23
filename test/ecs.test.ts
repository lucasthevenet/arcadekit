import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import { Input, Message, Player, Scene } from "arcadekit"
import { Entity, Phase, Query, Resource, System, World } from "arcadekit/ecs"
import { Story } from "arcadekit/testing"
import {
  Cargo, Courier, Couriers, CouriersLogic, Course, Delivered, Dispatch, Dispatched, Drift, FinishLine,
  Frozen, InvalidSpeed, Movers, Packages, Position, Velocity
} from "../examples/couriers/couriers.ts"

const you = Player.Id.make("0")
const payload = (x = 0) => ({ position: { x, y: 8 }, velocity: { x: 1, y: -1 }, cargo: { parcel: "box" } })
const send = () => new Dispatch({ parcel: "a", speed: 3 })

it.effect("decision facts spawn before motion, and system facts drive the model", () => Effect.gen(function*() {
  const story = yield* Story.simulate(CouriersLogic, { props: { distance: 12 }, roster: [you] })
  const run = (ticks = 1) => {
    const before = story.events.length
    story.tick(ticks)
    return story.events.slice(before).map(fact => fact.body)
  }
  story.submit(you, Couriers, new Dispatch({ parcel: "a", speed: 0 }))
  assert.deepEqual(run(), [new InvalidSpeed()])
  assert.equal(story.world(Couriers)!.size, 0)
  story.submit(you, Couriers, send())
  assert.deepEqual(run(), [new Dispatched({ parcel: "a", speed: 3 })])
  const [parcel] = story.world(Couriers)!.rows(Packages)
  assert.equal(parcel!.at.x, 3)
  assert.deepEqual(run(3), [new Delivered({ parcel: "a", tick: 5 })])
  assert.deepEqual(story.model(Couriers), { delivered: 1 })
  assert.equal(story.world(Couriers)!.size, 0)
  assert.equal(parcel!.at.x, 3)
  assert.ok(Object.isFrozen(parcel!.cargo))
}))

it.effect("a system fact can route a game, and a replacement owns a fresh world", () => Effect.gen(function*() {
  class Again extends Message.player("Again") {}
  const Done = Scene.simulation({ name: "Done", props: Schema.Struct({ parcel: Schema.String }) })
  const DoneLogic = Done.logic({})
  const Delivery = Scene.simulation({
    name: "Delivery", messages: [Again], model: Schema.Struct({ parcel: Schema.NullOr(Schema.String) })
  })
  const story = yield* Story.simulate(Delivery.logic({
    uses: [Scene.optional(Couriers)],
    children: ({ model }) => ({
      couriers: model.parcel === null && Scene.child(CouriersLogic, { props: { distance: 12 } }),
      done: model.parcel !== null && Scene.child(DoneLogic, { props: { parcel: model.parcel } })
    }),
    init: () => ({ parcel: null }),
    update: { Again: $ => $.set({ parcel: null }) },
    on: { Couriers: { Delivered: ($, { parcel }) => $.set({ parcel }) } }
  }), { roster: [you] })
  story.submit(you, Couriers, send())
  story.tick()
  const id = story.world(Couriers)!.rows(Movers)[0]!.entity
  story.tick(3)
  assert.deepEqual(story.model(Delivery), { parcel: "a" })
  assert.equal(story.world(Couriers), undefined)
  assert.ok(story.model(Done))
  story.submit(you, Delivery, new Again())
  story.tick()
  assert.equal(story.world(Couriers)!.size, 0)
  story.submit(you, Couriers, send())
  story.tick()
  assert.equal(story.world(Couriers)!.size, 1)
  assert.equal(story.world(Couriers)!.has(id), false)
}))

it("entity identity is world-local, generation-safe and stable across immutable snapshots", () => {
  const start = Course.initial(w => { w.spawn(Courier, payload()) })
  const a = start.rows(Movers)[0]!.entity
  const other = Course.initial(w => { w.spawn(Courier, payload()) })
  assert.ok(Option.isNone(other.get(a, Position)))
  assert.throws(() => Course.commands(other, w => { w.despawn(a) }), /Stale or foreign/)
  const hidden = Course.commands(start, w => {
    w.attach(a, Frozen)
    w.set(a, Position, { x: 55, y: 1 })
    assert.equal(w.count(Movers), 1)
  })
  assert.equal(hidden.count(Movers), 0)
  assert.equal(hidden.count(Query.make({ with: [Frozen] })), 1)
  assert.equal(Option.getOrThrow(start.get(a, Position)).x, 0)
  assert.equal(Option.getOrThrow(hidden.get(a, Position)).x, 55)
  assert.equal(start.count(Movers), 1)
  const active = Course.commands(hidden, w => { w.detach(a, Frozen) })
  assert.equal(active.count(Movers), 1)
  const gone = Course.commands(active, w => { w.despawn(a) })
  const next = Course.commands(gone, w => {
    const pending = w.spawn(Courier, payload(6))
    assert.equal(w.has(pending), false)
    assert.equal(w.size, 0)
  })
  const b = next.rows(Movers)[0]!.entity
  assert.equal(b.index, a.index)
  assert.equal(b.generation, a.generation + 1)
  assert.ok(Option.isNone(next.resolve(Entity.ref(a))))
  assert.equal(Option.getOrThrow(next.resolve(Entity.ref(b))), b)
  assert.throws(() => Course.commands(next, w => { w.despawn(a) }), /Stale/)
  const changes = World.diff(active, next, Movers)
  assert.deepEqual(changes.added.map(r => r.entity), [b])
  assert.deepEqual(changes.removed.map(r => r.entity), [a])
  assert.equal(changes.changed.length, 0)
  assert.equal(World.diff(start, active, Movers).changed[0]!.p.x, 55)
  assert.equal(World.diff(start, start, Movers).changed.length, 0)
})

it.effect("same-phase structural changes wait for the barrier and later phases see them", () => Effect.gen(function*() {
  const observed: number[] = []
  const Active = Query.make({ with: [Position, Velocity], without: [Frozen] })
  const Mark = System.define("Mark", { phase: Phase.intent, commands: true, query: Active })
    .make(({ rows, attach }) => {
      rows.forEach(({ entity }) => { attach(entity, Frozen) })
    })
  const Check = System.define("Check", { phase: Phase.intent, query: Active })
    .make(({ rows }) => { observed.push(rows.count) })
  const world = World.define({
    components: [Position, Velocity, Cargo, Frozen], systems: [Drift, Mark, Check]
  })
  const Test = Scene.simulation({ name: "Test", world })
  const story = yield* Story.simulate(Test.logic({
    init({ world }) { world.spawn(Courier, payload()); return {} },
    step($) { observed.push($.world.count(Movers)); return $ }
  }))
  story.tick()
  assert.deepEqual(observed, [1, 0])
  assert.equal(story.world(Test)!.rows(Packages)[0]!.at.x, 0)
  assert.equal(story.world(Test)!.count(Movers), 0)
}))

it.effect("resource access, sparse values, actions, frequency and system order are explicit", () => Effect.gen(function*() {
  const Total = Resource.make("Total", Schema.Int, () => 0)
  const Pad = Input.actions("ecs", { boost: Input.button([Input.key("Space")]) })
  const Multiply = System.define("Multiply", {
    phase: Phase.motion, write: { total: Total }, query: Query.make({ write: { package: Cargo } })
  }).make(({ resources, rows }) => {
    resources.total *= 2
    rows.forEach(row => { row.package = { parcel: row.package.parcel + "!" } })
  }).pipe(System.after("Count"), System.every(2), System.when(({ tick }) => tick <= 2))
  const Count = System.define("Count", {
    phase: Phase.motion, actions: { boost: Pad.boost }, write: { total: Total }, read: { line: FinishLine }
  }).make(({ resources, seats }) => {
    resources.total += seats.some(seat => seat.input.boost) ? resources.line : 1
  })
  const world = World.define({
    components: [Position, Velocity, Cargo], resources: [Total, FinishLine], systems: [Multiply, Count]
  })
  assert.deepEqual(world.plan.map(s => s.name), ["Count", "Multiply"])
  const Test = Scene.simulation({ name: "Test", world, input: { boost: Pad.boost } })
  const story = yield* Story.simulate(Test.logic({
    init({ world }) { world.spawn(Courier, payload()); return {} }
  }), { roster: [you] })
  story.hold(you, Pad.boost, true)
  story.tick()
  const first = story.world(Test)!
  assert.equal(first.resource(Total), 12)
  story.hold(you, Pad.boost, false)
  story.tick()
  assert.equal(story.world(Test)!.resource(Total), 26)
  story.tick(2)
  const fourth = story.world(Test)!
  assert.equal(fourth.resource(Total), 28)
  assert.equal(first.rows(Packages)[0]!.cargo.parcel, "box")
  assert.equal(fourth.rows(Packages)[0]!.cargo.parcel, "box!")
}))
