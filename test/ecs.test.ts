import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { type Context, Effect, Option, Schema } from "effect"
import { Input, Node, Player } from "arcadekit"
import { Entity, Phase, Query, Resource, System, World } from "arcadekit/ecs"
import { Story } from "arcadekit/testing"
import { Cargo, Courier, Couriers, CouriersGame, Course, Delivered, Dispatch, Dispatched, Drift, FinishLine, Frozen, InvalidSpeed, Movers, Packages, Position, Velocity } from "./fixtures/couriers/couriers.ts"

const you = Player.Id.make("0")
const payload = (x = 0) => ({ position: { x, y: 8 }, velocity: { x: 1, y: -1 }, cargo: { parcel: "box" } })
const order = new Dispatch({ parcel: "a", speed: 3 })
const course = (couriers: Context.Service.Shape<typeof Couriers>) => couriers.course

it.effect("a node spawns before motion, and what a system sends drives its state", () => Effect.gen(function*() {
  const story = yield* Story.simulate(CouriersGame, { props: { distance: 12 }, roster: [you] })
  const run = (ticks = 1) => {
    const before = story.emitted.length
    story.tick(ticks)
    return story.emitted.slice(before).map(fact => fact.message)
  }
  story.raise(you, new Dispatch({ parcel: "a", speed: 0 }))
  assert.deepEqual(run(), [new InvalidSpeed()])
  assert.equal(story.read(course).size, 0)
  story.raise(you, order)
  assert.deepEqual(run(), [new Dispatched({ parcel: "a", speed: 3 })])
  const [parcel] = story.read(course).rows(Packages)
  assert.equal(parcel!.at.x, 3)
  assert.deepEqual(run(3), [new Delivered({ parcel: "a", tick: 5 })])
  assert.equal(story.read(couriers => couriers.delivered), 1)
  assert.equal(story.read(course).size, 0)
  assert.equal(parcel!.at.x, 3)
  assert.ok(Object.isFrozen(parcel!.cargo))
}))

it.effect("what a system sends can end the node of its world, and the next one owns a fresh world", () => Effect.gen(function*() {
  const Pad = Input.actions("Delivery", { Again: Input.button() })
  class Done extends Node.Service<Done>()("Done", {
    make: ({ parcel }: { readonly parcel: string }) => Effect.succeed({ parcel })
  }) {}
  class Delivery extends Node.Service<Delivery>()("Delivery", {
    make: Effect.fnUntraced(function*() {
      const arrived = yield* Node.signal<string>()
      const routes = yield* Node.group("Routes", Couriers, route =>
        Node.connect(route.arrived, ({ parcel }) => arrived.emit(parcel)))
      const done = yield* Node.group("Done", Done)
      yield* routes.spawn({ distance: 12 })
      yield* Node.connect(arrived, parcel => Effect.andThen(routes.free(), done.spawn({ parcel })))
      yield* Node.connect(Player.anyone.pressed(Pad.Again), () =>
        Effect.andThen(done.free(), routes.spawn({ distance: 12 })))
      return { done: done.all, courses: Effect.flatMap(routes.all, Effect.forEach(course)) }
    })
  }) {}
  const story = yield* Story.simulate(
    Node.simulation(Delivery, { input: [Pad], accepts: [Dispatch], emits: [Dispatched, InvalidSpeed, Delivered] }), { roster: [you] }
  )
  const courses = () => story.read(delivery => delivery.courses)
  story.tell(you, order)
  const id = courses()[0]!.rows(Movers)[0]!.entity
  story.tick(3)
  assert.deepEqual(story.read(delivery => delivery.done), [{ parcel: "a" }])
  assert.deepEqual(courses(), [])
  story.press(you, Pad.Again)
  assert.deepEqual(story.read(delivery => delivery.done), [])
  assert.deepEqual(courses().map(world => world.size), [0])
  story.tell(you, order)
  assert.deepEqual(courses().map(world => world.size), [1])
  assert.equal(courses()[0]!.has(id), false)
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
  const check = (name: string, phase: Phase.Phase) => System.define(name, { phase, query: Active })
    .make(({ rows }) => { observed.push(rows.count) })
  const world = World.define({
    components: [Position, Velocity, Cargo, Frozen], systems: [Drift, Mark, check("Beside", Phase.intent), check("Later", Phase.contacts)]
  })
  class Test extends Node.Service<Test>()("Test", {
    make: () => Effect.map(World.add("World", world, world => void world.spawn(Courier, payload())), held => held.view)
  }) {}
  const story = yield* Story.simulate(Node.simulation(Test))
  story.tick()
  assert.deepEqual(observed, [1, 0])
  assert.equal(story.read(view => view).rows(Packages)[0]!.at.x, 0)
  assert.equal(story.read(view => view).count(Movers), 0)
}))

it.effect("resource access, sparse values, actions, frequency and system order are explicit", () => Effect.gen(function*() {
  const Total = Resource.make("Total", Schema.Int, () => 0)
  const Pad = Input.actions("Ecs", { Boost: Input.button([Input.key("Space")]) })
  const Multiply = System.define("Multiply", {
    phase: Phase.motion, write: { total: Total }, query: Query.make({ write: { package: Cargo } })
  }).make(({ resources, rows }) => {
    resources.total *= 2
    rows.forEach(row => { row.package = { parcel: row.package.parcel + "!" } })
  }).pipe(System.after("Count"), System.every(2), System.when(({ tick }) => tick <= 2))
  const Count = System.define("Count", {
    phase: Phase.motion, actions: { Boost: Pad.Boost }, write: { total: Total }, read: { line: FinishLine }
  }).make(({ resources, seats }) => {
    resources.total += seats.some(seat => seat.input.Boost) ? resources.line : 1
  })
  const world = World.define({
    components: [Position, Velocity, Cargo], resources: [Total, FinishLine], systems: [Multiply, Count]
  })
  assert.deepEqual(world.plan.map(s => s.name), ["Count", "Multiply"])
  class Test extends Node.Service<Test>()("Test", {
    make: () => Effect.map(World.add("World", world, world => void world.spawn(Courier, payload())), held => held.view)
  }) {}
  const story = yield* Story.simulate(Node.simulation(Test, { input: [Pad] }), { roster: [you] })
  story.hold(you, Pad.Boost, true)
  story.tick()
  const first = story.read(view => view)
  assert.equal(first.resource(Total), 12)
  story.hold(you, Pad.Boost, false)
  story.tick()
  assert.equal(story.read(view => view).resource(Total), 26)
  story.tick(2)
  const fourth = story.read(view => view)
  assert.equal(fourth.resource(Total), 28)
  assert.equal(first.rows(Packages)[0]!.cargo.parcel, "box")
  assert.equal(fourth.rows(Packages)[0]!.cargo.parcel, "box!")
}))
