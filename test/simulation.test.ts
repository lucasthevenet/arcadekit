import { strict as assert } from "node:assert"
import { test } from "node:test"
import { Effect, Schema } from "effect"
import { Action, Event, Input, Scene, Tick } from "arcadekit"
import { Boost, Race } from "../examples/race.ts"

test("absolute time produces exactly 60 ticks at common refresh rates", () => {
  for (const fps of [30, 60, 90, 120, 144]) {
    const clock = Tick.driver(Tick.fixed(60))
    let ticks = 0
    for (let index = 0; index <= fps; index++) ticks += clock.advance(index * 1000 / fps).steps
    assert.equal(ticks, 60)
    clock.reset()
    ticks = 0
    const online = Tick.driver(Tick.fixed(60), { backlog: "retain" })
    let local = 0
    let dropped = 0
    for (let index = 0; index <= fps * 2; index++) {
      const time = index * 1000 / fps
      if (time > 300 && time < 600) continue
      const result = clock.advance(time)
      local += result.steps
      dropped += result.dropped
      ticks += online.advance(time).steps
    }
    assert.equal(ticks, 120)
    assert.equal(local + dropped, 120)
    assert.ok(dropped > 0)
  }
})

test("clock limits, reset and interpolation have explicit semantics", () => {
  assert.throws(() => Tick.fixed(0), RangeError)
  assert.throws(() => Tick.driver(Tick.fixed(60), { maxSteps: 1.5 }), RangeError)
  const clock = Tick.driver(Tick.fixed(60), { backlog: "retain", maxSteps: 2 })
  assert.equal(clock.advance(500).steps, 0)
  assert.deepEqual(clock.advance(575), { steps: 2, backlog: 2, dropped: 0, alpha: 1 })
  assert.deepEqual(clock.advance(575), { steps: 2, backlog: 0, dropped: 0, alpha: 0.5 })
  assert.throws(() => clock.advance(560), RangeError)
  clock.reset()
  assert.deepEqual(clock.advance(2), { steps: 0, backlog: 0, dropped: 0, alpha: 0 })
})

test("wire actions require the exact tag and reject extra fields", () => {
  assert.ok(Effect.runSync(Race.decodeAction({ _tag: "Boost" })) instanceof Boost)
  for (const input of [null, {}, { _tag: "Boost", distance: 900 }, { _tag: "Finished" },
    { _tag: "constructor" }, Object.create({ _tag: "Boost" })]) {
    assert.ok(Effect.runSync(Effect.flip(Race.decodeAction(input))) instanceof Scene.InvalidAction)
  }
})

test("checkpoint identity, schema, RNG state and game invariants are all rechecked", () => {
  const start = Race.initial({ runId: "round-trip" })
  const text = Race.checkpoint(start)
  assert.deepEqual(Effect.runSync(Race.restore(text)), start)
  for (const change of [
    { scene: "Wrong" }, { version: 2 }, { hz: 120 }, { extra: true }, { props: { runId: 1 } },
    { tick: -1 }, { tick: Number.MAX_SAFE_INTEGER + 1 }, { randomState: 2 ** 32 },
    { model: { ...start.model, charges: -1 } }, { model: { ...start.model, finished: true } }
  ]) {
    const altered = JSON.stringify({ ...JSON.parse(text), ...change })
    assert.ok(Effect.runSync(Effect.flip(Race.restore(altered))) instanceof Scene.InvalidCheckpoint)
  }
  assert.ok(Effect.runSync(Effect.flip(Race.restore("bad json"))) instanceof Scene.InvalidCheckpoint)
  assert.throws(() => Race.step({ ...start }), /Expected state from this scene/)
})

test("seeded draws survive a checkpoint and held input resets every tick", () => {
  const scene = Scene.define({
    name: "Draw", version: 2, clock: Tick.fixed(50),
    model: Schema.Struct({ samples: Schema.Array(Schema.Finite), moving: Schema.Boolean, x: Schema.Finite }),
    input: { x: Input.axis(), moving: Input.button() }
  }).logic({
    init: ({ random }) => ({ samples: [random()], moving: false, x: 0 }),
    step: $ => $.evolve({
      moving: $.input.moving,
      x: n => n + $.input.x,
      samples: values => [...values, $.random()]
    })
  })
  const initial = scene.initial({}, { seed: 9 })
  const state = scene.step(initial, { input: { x: -0.5, moving: true } }).state
  const copy = Effect.runSync(scene.restore(scene.checkpoint(state)))
  assert.deepEqual(scene.step(copy), scene.step(state))
  assert.deepEqual(scene.step(initial).state.model.samples, state.model.samples)
  assert.notDeepEqual(initial.model.samples, scene.initial({}, { seed: 10 }).model.samples)
  assert.ok(Object.isFrozen(state.model.samples))
  assert.ok(Object.isFrozen(state.model))
  assert.equal(state.model.moving, true)
  assert.equal(scene.step(copy).state.model.moving, false)
  assert.equal(scene.step(copy).state.model.x, -0.5)
  assert.throws(() => scene.step(initial, { input: { x: NaN } }), TypeError)
  assert.throws(() => scene.step(initial, { input: { x: 1.01 } }), TypeError)
  assert.throws(() => scene.initial({}, { seed: -1 }), RangeError)
})

test("encoded data is decoded once at the boundary", () => {
  class Moved extends Event.make("Moved", { x: Schema.NumberFromString }) {}
  class Move extends Action.make("Move", { input: { x: Schema.NumberFromString }, events: [Moved] }) {}
  const scene = Scene.define({
    name: "Move", clock: Tick.fixed(60), actions: [Move],
    model: Schema.Struct({ x: Schema.NumberFromString })
  }).logic({
    init: () => ({ x: 0 }),
    decide: { Move: (_, a) => [new Moved({ x: a.x })] },
    evolve: { Moved: (_, event) => ({ x: event.x }) }
  })
  const action = Effect.runSync(scene.decodeAction({ _tag: "Move", x: "11" }))
  const { state } = scene.step(scene.initial({}), { actions: [action] })
  assert.equal(state.model.x, 11)
  const serialized = scene.checkpoint(state)
  assert.equal(JSON.parse(serialized).model.x, "11")
  assert.deepEqual(Effect.runSync(scene.restore(serialized)), state)
})

test("dynamic callers cannot bypass protocol checks", () => {
  const definition = Scene.define({
    name: "Dynamic", model: Schema.Struct({}), clock: Tick.fixed(60), actions: [Boost]
  })
  assert.throws(() => definition.logic({ init: () => ({}) } as never), /Missing handler/)
  const scene = definition.logic({
    init: () => ({}), evolve: { Boosted: m => m },
    decide: { Boost: () => [{ _tag: "Other" }] as never }
  })
  assert.throws(() => scene.step(scene.initial({}), { actions: [new Boost()] }), /Undeclared outcome/)
  const empty = Scene.define({ name: "Empty", model: Schema.Struct({}), clock: Tick.fixed(60) })
  const suspended = empty.logic({ init: () => ({}), step: () => Effect.void as never })
  assert.throws(() => suspended.step(suspended.initial({})), /synchronous/)
})

test("a no-props scene accepts only an empty record and keeps unchanged subtrees", () => {
  const scene = Scene.define({
    name: "Tree", clock: Tick.fixed(60),
    model: Schema.Struct({ location: Schema.Struct({ x: Schema.Int }), y: Schema.Int })
  }).logic({
    init: () => ({ location: { x: 2 }, y: 1 }),
    step: $ => $.evolve({ y: n => n + 1 })
  })
  for (const value of [true, { foo: "unknown" }, 123, []]) {
    assert.throws(() => scene.initial(value as never))
  }
  const start = scene.initial({})
  assert.equal(scene.step(start).state.model.location, start.model.location)
  const json = JSON.stringify({ ...JSON.parse(scene.checkpoint(start)), props: 5 })
  assert.ok(Effect.runSync(Effect.flip(scene.restore(json))) instanceof Scene.InvalidCheckpoint)
})
