import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import { Message, Session, Input, Scene, Tick } from "arcadekit"
import { Entity, Phase, Query, Resource, System, World } from "arcadekit/ecs"
import { Story } from "arcadekit/testing"
import {
  Cargo, Courier, Couriers, Course, Delivered, Dispatch, Dispatched, Drift, FinishLine,
  Frozen, InvalidSpeed, Movers, Packages, Position, Velocity
} from "../examples/couriers/couriers.ts"

const payload = (x = 0) => ({ position: { x, y: 8 }, velocity: { x: 1, y: -1 }, cargo: { parcel: "box" } })
const send = () => new Dispatch({ parcel: "a", speed: 3 })
const blank = { name: "Test", clock: Tick.fixed(60), model: Schema.Struct({}) }

it("decision facts spawn before motion, system facts drive the model and the existing story cursor", () => {
  const story = Story.start(Couriers, {})
  story.send(new Dispatch({ parcel: "a", speed: 0 })).step().emitted(new InvalidSpeed())
  assert.equal(story.state.world.size, 0)
  story.send(send()).step().emitted(new Dispatched({ parcel: "a", speed: 3 }))
  const [parcel] = story.state.world.rows(Packages)
  assert.equal(parcel!.at.x, 3)
  story.step(3).emitted(new Delivered({ parcel: "a", tick: 5 })).expect({ delivered: 1 }).done()
  assert.equal(story.state.world.size, 0)
  assert.equal(parcel!.at.x, 3)
  assert.ok(Object.isFrozen(parcel!.cargo))
})

it.effect("a system fact can route a live game, and a replacement owns a fresh world", () =>
  Effect.gen(function*() {
    const done = Scene.define({ ...blank, name: "Done", props: Schema.Struct({ parcel: Schema.String }) })
      .logic({ init: () => ({}) })
    class Complete extends Message.make("Complete", { input: { parcel: Schema.String } }) {}
    class Again extends Message.make("Again") {}
    const game = Scene.define({
      name: "Delivery", messages: [Again, Complete], model: Schema.Struct({ parcel: Schema.NullOr(Schema.String) }),
      mounts: ({ model }) => ({
        couriers: model.parcel === null && Scene.hosted(Couriers, {
          props: {}, onEmit: event => event._tag === "Delivered" ? new Complete({ parcel: event.parcel }) : undefined
        }),
        done: model.parcel !== null && Scene.hosted(done, { props: { parcel: model.parcel } })
      })
    }).logic({
      init: () => ({ parcel: null }),
      update: { Complete: ($, { parcel }) => $.set({ parcel }), Again: $ => $.set({ parcel: null }) }
    })
    const match = yield* Session.open(game, {})
    const ticket = yield* match.send(Couriers, send())
    const first = (yield* match.step()).state.current
    assert.equal(first.name, "Couriers")
    const id = first.state.world.rows(Movers)[0]!.entity
    assert.ok((yield* ticket.awaitConfirmed).tick > 0)
    for (let t = 0; t < 3; t++) yield* match.step()
    assert.deepEqual(yield* match.read(s => s.current.state.props), { parcel: "a" })
    yield* match.send(game, new Again())
    yield* match.step()
    yield* match.send(Couriers, send())
    const again = (yield* match.step()).state.current
    assert.equal(again.name, "Couriers")
    assert.equal(again.state.world.size, 1)
    assert.equal(again.state.world.has(id), false)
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

it("same-phase structural changes wait for the barrier and later phases see them", () => {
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
  const scene = Scene.define({ ...blank, world }).logic({
    init({ world }) { world.spawn(Courier, payload()); return {} },
    step($) { observed.push($.world.count(Movers)); return $.model }
  })
  const state = scene.step(scene.initial({})).state
  assert.deepEqual(observed, [1, 0])
  assert.equal(state.world.rows(Packages)[0]!.at.x, 0)
  assert.equal(state.world.count(Movers), 0)
})

it("resource access, sparse values, inputs, frequency and system order are explicit", () => {
  const Total = Resource.make("Total", Schema.Int, () => 0)
  const input = Input.layout({ boost: Input.button() })
  const Multiply = System.define("Multiply", {
    phase: Phase.motion, write: { total: Total }, query: Query.make({ write: { package: Cargo } })
  }).make(({ resources, rows }) => {
    resources.total *= 2
    rows.forEach(row => { row.package = { parcel: row.package.parcel + "!" } })
  }).pipe(System.after("Count"), System.every(2), System.when(({ tick }) => tick <= 2))
  const Count = System.define("Count", {
    phase: Phase.motion, input, write: { total: Total }, read: { line: FinishLine }
  }).make(({ resources, input }) => { resources.total += input.boost ? resources.line : 1 })
  const world = World.define({
    components: [Position, Velocity, Cargo], resources: [Total, FinishLine], systems: [Multiply, Count]
  })
  assert.deepEqual(world.plan.map(s => s.name), ["Count", "Multiply"])
  const scene = Scene.define({ ...blank, input, world }).logic({
    init({ world }) { world.spawn(Courier, payload()); return {} }
  })
  const first = scene.step(scene.initial({}), { input: { boost: true } }).state
  assert.equal(first.world.resource(Total), 12)
  const second = scene.step(first).state
  assert.equal(second.world.resource(Total), 26)
  const fourth = scene.step(scene.step(second).state).state
  assert.equal(fourth.world.resource(Total), 28)
  assert.equal(first.world.rows(Packages)[0]!.cargo.parcel, "box")
  assert.equal(fourth.world.rows(Packages)[0]!.cargo.parcel, "box!")
})
