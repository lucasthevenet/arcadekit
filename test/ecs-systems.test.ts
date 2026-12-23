import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import { Input, Player, Scene, Session } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, Resource, System, World } from "arcadekit/ecs"
import { Story } from "arcadekit/testing"
import { RecordDelivery, Delivered, Drift, Frozen, Movers, Position, Velocity } from "../examples/couriers/couriers.ts"

const you = Player.Id.make("0")
const Particle = Prefab.make("Particle", { p: Position, v: Velocity })
const data = (x: number) => ({ p: { x, y: -x }, v: { x: 1, y: 2 } })
const components = [Position, Velocity, Frozen] as const
const spec = { phase: Phase.motion, query: Movers } as const

it("compilation orders phases and dependencies and rejects ambiguous schedules", () => {
  const later = System.define("Later", spec).make(() => {})
  const third = System.define("Third", spec).make(() => {})
  const cleanup = System.define("Cleanup", { phase: Phase.cleanup }).make(() => {})
  const plan = System.plan([
    cleanup, third, later.pipe(System.after(Drift), System.before(third)), Drift
  ])
  assert.deepEqual(plan.map(s => s.name), ["Drift", "Later", "Third", "Cleanup"])
  const group = System.group(Drift, later, third)
  const ordered = World.define({ components, systems: [cleanup, ...group] })
  assert.deepEqual(ordered.plan.map(s => s.name), ["Drift", "Later", "Third", "Cleanup"])
  assert.throws(() => System.plan(System.group(cleanup, Drift)), /reverses phase/)
  assert.throws(() => System.plan([Drift, later]), /Unordered writes to Position/)
  assert.throws(() => System.plan([Drift, Drift]), /Duplicate system/)
  assert.throws(() => System.plan([Drift.pipe(System.after(later))]), /Missing system/)
  assert.throws(() => System.plan([Drift.pipe(System.after(cleanup)), cleanup]), /reverses phase/)
  assert.throws(() => System.plan([Drift.pipe(System.after(later)), later.pipe(System.after(Drift))]), /cycle/)
  assert.throws(() => System.plan([Drift.pipe(System.every(0))]), /interval/)
  assert.throws(() => World.define({ components: [Position, Position] }), /Duplicate component/)
  assert.throws(() => World.define({ components: [Position], systems: [Drift as never] }), /Unregistered component/)
  assert.throws(() => Query.make({ with: [Frozen], without: [Frozen] }), /Contradictory/)
  assert.throws(() => Query.make({ read: { a: Position }, write: { b: Position } }), /Repeated/)
  assert.throws(() => Query.make({ read: { entity: Velocity } }), /alias/)
})

it("systems must declare compatible scene actions, messages and facts", () => {
  const tell = System.define("Tell", { phase: Phase.commit, emits: [Delivered] }).make(() => {})
  const Pad = Input.actions("Systems", { Go: Input.button([Input.key("KeyG")]) })
  const drive = System.define("Drive", { phase: Phase.input, actions: { Go: Pad.Go } }).make(() => {})
  const say = System.define("Say", { phase: Phase.commit, sends: [RecordDelivery] }).make(() => {})
  const host = (system: unknown) => () => Scene.simulation({
    name: "Particle", world: World.define({ components: [], systems: [system as never] })
  }).logic({})
  assert.throws(host(tell), /does not list Delivered in emits, which Tell emits/)
  assert.throws(host(say), /does not list RecordDelivery in accepts, which Say sends/)
  assert.throws(host(drive), /does not list Systems\.Go, which Drive reads/)
})

it.effect("rows, resources, commands, and scene writers expire and no read aliases allow writes", () => Effect.gen(function*() {
  const global = Resource.make("Global", Schema.Int, () => 2)
  const captured: Array<() => unknown> = []
  const inspect = System.define("Inspect", { ...spec, read: { n: global }, commands: true }).make($ => {
    $.rows.forEach(({ p, v, entity }) => {
      assert.throws(() => Reflect.set(v, "x", 9), /read-only/)
      assert.throws(() => Reflect.set($.resources, "n", 4), /Read-only/)
      p.x++
      captured.push(() => p.x, () => v.y, () => $.despawn(entity))
    })
    captured.push(() => $.resources.n, () => $.rows.forEach(() => {}), () => $.random())
  })
  const world = World.define({ components, systems: [inspect], resources: [global] })
  const Test = Scene.simulation({ name: "Particle", world })
  const story = yield* Story.simulate(Test.logic({
    init({ world }) {
      world.spawn(Particle, data(1))
      captured.push(() => world.spawn(Particle, data(3)))
      return {}
    },
    step: $ => $.tick === 1 ? $.write(world => { captured.push(() => world.spawn(Particle, data(4))) }) : $
  }))
  story.tick()
  assert.equal(captured.length, 8)
  for (const access of captured) assert.throws(access, /expired/)
  assert.equal(story.world(Test)!.rows(Movers)[0]!.p.x, 2)
}))

it.effect("chunk and row kernels agree on holes, multiple blocks and a tail without exposing live buffers", () => Effect.gen(function*() {
  let leaked: Int32Array | undefined
  let readEntity: (() => unknown) | undefined
  const bulk = System.define("Bulk", spec).make(({ rows }) => {
    let seen = 0
    rows.chunks(({ p, v, length, entity }) => {
      assert.equal(p.x.length, length)
      assert.equal(entity(0).index, p.x[0])
      for (let i = 0; i < length; i++) {
        p.x[i] = p.x[i]! + v.x[i]!
        p.y[i] = p.y[i]! + v.y[i]!
      }
      seen += length
      leaked = p.x
      readEntity = () => entity(0)
      ;(v.x as Int32Array).fill(9)
    })
    assert.equal(seen, rows.count)
  })
  const simulate = (system: typeof Drift | typeof bulk) => Effect.gen(function*() {
    const world = World.define({ components, systems: [system] })
    const Test = Scene.simulation({ name: "Particle", world })
    const story = yield* Story.simulate(Test.logic({
      init({ world }) {
        for (let i = 0; i < 8300; i++) {
          const id = world.spawn(Particle, data(i))
          if (i === 0 || i === 3 || i >= 8280 && i % 2 === 0) world.attach(id, Frozen)
        }
        return {}
      }
    }))
    const initial = story.world(Test)!
    story.tick()
    leaked?.fill(-1)
    assert.equal(initial.rows(Movers)[0]!.p.x, 1)
    return story.world(Test)!.rows(Query.make({ read: { pos: Position, vel: Velocity } }))
  })
  const result = yield* simulate(bulk)
  assert.ok(readEntity)
  assert.throws(readEntity, /expired/)
  assert.deepEqual(result, yield* simulate(Drift))
  assert.equal(result[0]!.pos.x, 0)
  assert.equal(result[1]!.pos.x, 2)
  assert.equal(result[1]!.vel.x, 1)
}))

it.effect("a throwing kernel leaves no partial updates and the session keeps its last checkpoint", () => Effect.gen(function*() {
  const broken = System.define("Break", spec).make(({ rows }) => {
    rows.forEach(({ p }) => { p.x++ })
    throw new Error("simulated failure")
  })
  const Test = Scene.simulation({ name: "Particle", world: World.define({ components, systems: [broken] }) })
  const TestLogic = Test.logic({
    init({ world }) { world.spawn(Particle, data(42)); return {} }
  })
  const story = yield* Story.simulate(TestLogic)
  const saved = story.checkpoint()
  assert.throws(() => story.tick(), /simulated failure/)
  assert.equal(story.checkpoint(), saved)
  const session = yield* Session.run(Session.local(TestLogic, { seats: 2 }))
  const start = session.checkpoint()
  const error = yield* Effect.flip(session.tick())
  assert.ok(error instanceof Session.TickFailed)
  assert.equal(error.tick, 1)
  assert.equal(session.checkpoint(), start)
  assert.equal(session.world(Test)!.rows(Movers)[0]!.p.x, 42)
}))

it.effect("packed fields validate on ingestion, and invalid runtime callbacks cannot bypass synchrony", () => Effect.gen(function*() {
  const Flags = Component.struct("Flags", { n: Field.u8(), x: Field.f32() })
  const Bits = Prefab.make("Bits", { flags: Flags, frozen: Frozen })
  const world = World.define({ components: [Flags, Frozen] })
  const state = world.initial(w => { w.spawn(Bits, { flags: { n: 255, x: 0.1 } }) })
  const id = state.rows(Query.make({ with: [Frozen] }))[0]!.entity
  assert.equal(Option.getOrThrow(state.get(id, Flags)).x, Math.fround(0.1))
  assert.throws(() => world.commands(state, w => { w.set(id, Flags, { n: 256, x: 1 }) }), /u8/)
  assert.throws(() => world.commands(state, w => { w.set(id, Flags, { n: 1, x: Infinity }) }), /finite/)
  assert.throws(() => world.commands(state, w => { w.detach(id, Frozen); w.attach(id, Frozen) }), /Duplicate/)
  assert.throws(() => world.commands(state, w => { w.attach(id, Frozen) }), /already/)
  assert.ok(state.has(id, Frozen))
  const invalid = System.define("Async", spec).make(() => Effect.void as never)
  const Bad = Scene.simulation({ name: "Particle", world: World.define({ components, systems: [invalid] }) })
  const story = yield* Story.simulate(Bad.logic({}))
  assert.throws(() => story.tick(), /synchronous/)
}))

it.effect("delivers system output in order after return", () => Effect.gen(function*() {
  let running = false
  const delivery = System.define("Delivery", {
    phase: Phase.contacts, emits: [Delivered], sends: [RecordDelivery]
  }).make(({ send, emit, tick }) => {
    running = true
    send(new RecordDelivery({ parcel: "first" }))
    emit(new Delivered({ parcel: "second", tick }))
    send(new RecordDelivery({ parcel: "third" }))
    running = false
  })
  const world = World.define({ components: [], systems: [delivery] })
  const Test = Scene.simulation({ name: "Particle", world, accepts: [RecordDelivery], emits: [Delivered] })
  const story = yield* Story.simulate(Test.logic({
    on: {
      RecordDelivery($, { parcel }) {
        assert.equal(running, false)
        return $.emit(new Delivered({ parcel, tick: $.tick }))
      }
    }
  }), { roster: [you] })
  story.tick()
  assert.deepEqual(story.emitted.map(fact => (fact.body as Delivered).parcel), ["first", "second", "third"])
}))

it.effect("late game messages observe a frozen gameplay model", () => Effect.gen(function*() {
  const late = System.define("Late", { phase: Phase.cleanup, sends: [RecordDelivery] }).make(({ send }) => {
    send(new RecordDelivery({ parcel: "box" }))
  })
  const Test = Scene.simulation({
    name: "Particle", accepts: [RecordDelivery], model: Schema.Struct({ n: Schema.Int }),
    world: World.define({ components: [], systems: [late] })
  })
  const story = yield* Story.simulate(Test.logic({
    init: () => ({ n: 0 }), step: $ => $.evolve({ n: 4 }),
    on: {
      RecordDelivery: $ => {
        assert.ok(Object.isFrozen($.model))
        return $.evolve({ n: n => n + 1 })
      }
    }
  }))
  story.tick()
  assert.deepEqual(story.model(Test), { n: 5 })
}))

it.effect("packed chunks use native integer widths and reject non-finite float writes atomically", () => Effect.gen(function*() {
  const Signal = Component.struct("Signal", { sequence: Field.u8(), level: Field.f32(), ["__proto__"]: Field.i16() })
  const Sample = Prefab.make("Sample", { signal: Signal })
  const signals = Query.make({ write: { s: Signal } })
  const advance = System.define("Advance", { phase: Phase.input, query: signals }).make(({ rows, tick }) => {
    rows.chunks(({ s }) => {
      assert.ok(s.sequence instanceof Uint8Array)
      assert.ok(s.level instanceof Float32Array)
      assert.ok(Object.hasOwn(s, "__proto__"))
      s.sequence[0] = s.sequence[0]! + 1
      s.level[0] = tick === 1 ? 0.1 : Infinity
      s.__proto__[0] = -42
    })
  })
  const world = World.define({ components: [Signal], systems: [advance] })
  const Test = Scene.simulation({ name: "Particle", world })
  const story = yield* Story.simulate(Test.logic({
    init({ world }) {
      world.spawn(Sample, { signal: { sequence: 255, level: 0, ["__proto__"]: 1 } })
      return {}
    }
  }))
  story.tick()
  const value = story.world(Test)!.rows(signals)[0]!.s
  assert.equal(value.sequence, 0)
  assert.equal(value.level, Math.fround(0.1))
  assert.equal(value.__proto__, -42)
  assert.throws(() => story.tick(), /Non-finite/)
  assert.deepEqual(story.world(Test)!.rows(signals)[0]!.s, value)
}))
