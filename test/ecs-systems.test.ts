import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import { Session, Input, Scene, Tick } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, Resource, System, World } from "arcadekit/ecs"
import { RecordDelivery, Delivered, Drift, Frozen, Movers, Position, Velocity } from "../examples/couriers/couriers.ts"

const blank = { name: "Particle", clock: Tick.fixed(60), model: Schema.Struct({}) }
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

it("systems must declare compatible scene inputs and facts", () => {
  const event = System.define("Emit", { phase: Phase.commit, events: [Delivered] }).make(() => {})
  const drive = System.define("Drive", { phase: Phase.input, input: Input.layout({ x: Input.axis() }) }).make(() => {})
  const init = () => ({})
  assert.throws(() => Scene.define({
    ...blank, world: World.define({ components: [], systems: [event] })
  }).logic({ init }), /Undeclared event/)
  assert.throws(() => Scene.define({
    ...blank, input: Input.layout({ x: Input.button() }), world: World.define({ components: [], systems: [drive] })
  }).logic({ init }), /incompatible input/)
})

it("rows, resources, commands, and scene writers expire and no read aliases allow writes", () => {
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
  const scene = Scene.define({ ...blank, world }).logic({
    init({ world }) {
      world.spawn(Particle, data(1))
      captured.push(() => world.spawn(Particle, data(3)))
      return {}
    }
  })
  const frame = scene.step(scene.initial({}))
  for (const access of captured) assert.throws(access, /expired/)
  assert.equal(frame.state.world.rows(Movers)[0]!.p.x, 2)
})

it("chunk and row kernels agree on holes, multiple blocks and a tail without exposing live buffers", () => {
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
  function simulate(system: typeof Drift | typeof bulk) {
    const world = World.define({ components, systems: [system] })
    const scene = Scene.define({ ...blank, world }).logic({
      init({ world }) {
        for (let i = 0; i < 8300; i++) {
          const id = world.spawn(Particle, data(i))
          if (i === 0 || i === 3 || i >= 8280 && i % 2 === 0) world.attach(id, Frozen)
        }
        return {}
      }
    })
    const initial = scene.initial({})
    const next = scene.step(initial).state
    leaked?.fill(-1)
    assert.equal(initial.world.rows(Movers)[0]!.p.x, 1)
    return next.world.rows(Query.make({ read: { pos: Position, vel: Velocity } }))
  }
  const result = simulate(bulk)
  assert.ok(readEntity)
  assert.throws(readEntity, /expired/)
  assert.deepEqual(result, simulate(Drift))
  assert.equal(result[0]!.pos.x, 0)
  assert.equal(result[1]!.pos.x, 2)
  assert.equal(result[1]!.vel.x, 1)
})

it.effect("a throwing kernel leaves no partial updates and the session keeps its last checkpoint", () => Effect.gen(function*() {
  const broken = System.define("Break", spec).make(({ rows }) => {
    rows.forEach(({ p }) => { p.x++ })
    throw new Error("simulated failure")
  })
  const world = World.define({ components, systems: [broken] })
  const scene = Scene.define({ ...blank, world }).logic({
    init({ world }) { world.spawn(Particle, data(42)); return {} }
  })
  const initial = scene.initial({})
  const saved = scene.checkpoint(initial)
  assert.throws(() => scene.step(initial), /simulated failure/)
  assert.equal(scene.checkpoint(initial), saved)
  yield* Effect.scoped(Effect.gen(function*() {
    const match = yield* Session.open(scene, {})
    const error = yield* Effect.flip(match.step())
    assert.ok(error instanceof Session.TickFailed)
    assert.equal(yield* match.checkpoint, saved)
    assert.equal(yield* Effect.flip(match.awaitExit), error)
  }))
}))

it("packed fields validate on ingestion, and invalid runtime callbacks cannot bypass synchrony", () => {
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
  const bad = Scene.define({ ...blank, world: World.define({ components, systems: [invalid] }) }).logic({ init: () => ({}) })
  assert.throws(() => bad.step(bad.initial({})), /synchronous/)
})

it("delivers system output in order after return, with no external receipts", () => {
  let running = false
  const delivery = System.define("Delivery", {
    phase: Phase.contacts, events: [Delivered], messages: [RecordDelivery]
  }).make(({ send, emit, tick }) => {
    running = true
    send(new RecordDelivery({ parcel: "first" }))
    emit(new Delivered({ parcel: "second", tick }))
    send(new RecordDelivery({ parcel: "third" }))
    running = false
  })
  const world = World.define({ components: [], systems: [delivery] })
  const init = () => ({})
  assert.throws(() => Scene.define({ ...blank, world, events: [Delivered] }).logic({ init }), /Undeclared game message/)
  const scene = Scene.define({ ...blank, world, messages: [RecordDelivery], events: [Delivered] }).logic({
    init, update: {
      RecordDelivery($, { parcel }) {
        assert.equal(running, false)
        return $.emit(new Delivered({ parcel, tick: $.tick }))
      }
    }
  })
  const frame = scene.step(scene.initial({}))
  assert.deepEqual(frame.events.map(e => e.parcel), ["first", "second", "third"])
  assert.deepEqual(frame.receipts, [])
})

it("does not route output events back to update", () => {
  const world = World.define({ components: [] })
  const scene = Scene.define({ ...blank, world, events: [Delivered] })
  // @ts-expect-error an output event is never an update handler
  assert.throws(() => scene.logic({ init: () => ({}), update: { Delivered: () => ({}) } }), /Unknown update/)
})

it("late game messages observe a frozen gameplay model and cannot hide an asynchronous step", () => {
  const late = System.define("Late", { phase: Phase.cleanup, messages: [RecordDelivery] }).make(({ send }) => {
    send(new RecordDelivery({ parcel: "box" }))
  })
  const definition = Scene.define({
    ...blank, messages: [RecordDelivery], model: Schema.Struct({ n: Schema.Int }),
    world: World.define({ components: [], systems: [late] })
  })
  const init = () => ({ n: 0 })
  const scene = definition.logic({
    init, step: $ => $.evolve({ n: 4 }),
    update: {
      RecordDelivery: ({ model }) => {
        assert.ok(Object.isFrozen(model))
        return { n: model.n + 1 }
      }
    }
  })
  assert.equal(scene.step(scene.initial({})).state.model.n, 5)
  const bad = definition.logic({
    init, step: () => Effect.void as never, update: { RecordDelivery: init }
  })
  assert.throws(() => bad.step(bad.initial({})), /synchronous/)
})

it("packed chunks use native integer widths and reject non-finite float writes atomically", () => {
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
  const scene = Scene.define({ ...blank, world }).logic({
    init({ world }) {
      world.spawn(Sample, { signal: { sequence: 255, level: 0, ["__proto__"]: 1 } })
      return {}
    }
  })
  const first = scene.step(scene.initial({})).state
  const value = first.world.rows(signals)[0]!.s
  assert.equal(value.sequence, 0)
  assert.equal(value.level, Math.fround(0.1))
  assert.equal(value.__proto__, -42)
  assert.throws(() => scene.step(first), /Non-finite/)
  assert.deepEqual(first.world.rows(signals)[0]!.s, value)
})
