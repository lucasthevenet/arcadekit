import assert from "node:assert/strict"
import test from "node:test"
import { Arbitrary, Effect, Schema } from "effect"
import { Input, Scene, Tick } from "arcadekit"
import { Property } from "arcadekit/testing"
import { Dash, Track } from "../examples/multiplayer.ts"
import { Boost, Race } from "../examples/race.ts"
import { Catch, Paint, Starfall } from "../examples/timers.ts"

test("arbitraries follow the scene's action classes, legal controls and supplied seed", async () => {
  const cases = Property.scenarios(Track, { minTicks: 16, maxTicks: 16, gameSeed: 0xffff_ffff })
  const sample = Arbitrary.sampleEffect(cases, { seed: 29, count: 12, size: 25 })
  const scenarios = await Effect.runPromise(sample)
  assert.deepEqual(scenarios, await Effect.runPromise(sample))
  const counts = new Set<number>()
  for (const scenario of scenarios) {
    assert.equal(scenario.gameSeed, 0xffff_ffff)
    assert.equal(scenario.batches.length, 16)
    for (const batch of scenario.batches) {
      assert.deepEqual(Input.sample(Track.spec.input, batch.input), { ...batch.input })
      counts.add(batch.actions!.length)
      for (const action of batch.actions!) assert.ok(action instanceof Dash)
    }
    const end = await Effect.runPromise(Property.run(Track, {}, scenario, { checkpointEvery: 4 }))
    assert.equal(end.tick, 16)
    assert.equal(end.randomSeed, scenario.gameSeed)
  }
  assert.deepEqual(counts, new Set([0, 1, 2]))
})

test("a falsification shrinks to a single action and replays with the original tick and cause", async () => {
  const invariant = (frame: Scene.Frame<typeof Race.spec>) => assert.equal(frame.state.model.charges, 2)
  const check = (replay?: string) => Effect.runPromise(Effect.flip(Property.check(Race, { runId: "r8" }, {
    seed: 19, runs: 60, maxTicks: 45, invariant, ...(replay && { replay })
  })))
  const error = await check()
  const result = error.result
  assert.ok(error instanceof Property.Failure)
  assert.equal(result._tag, "Falsified")
  assert.ok(result.shrinks > 0)
  assert.match(error.message, /Race invariant failed at tick 1/)
  assert.ok(error.message.includes(result.replay))
  assert.equal(result.shrunkInput.batches.length, 1)
  assert.deepEqual(result.shrunkInput.batches[0]!.actions, [new Boost()])
  const replay = (await check(result.replay)).result
  assert.equal(replay._tag, "Falsified")
  assert.deepEqual(replay.shrunkInput, result.shrunkInput)
  const violation = await Effect.runPromise(Effect.flip(
    Property.run(Race, { runId: "r8" }, result.shrunkInput, { invariant })
  ))
  assert.equal(violation.phase, "invariant")
  assert.equal(violation.tick, 1)
  assert.ok(violation.cause instanceof assert.AssertionError)
  const fixed = await Effect.runPromise(Effect.flip(Property.check(Race, { runId: "r8" }, {
    maxTicks: 45, replay: result.replay, invariant: frame => frame.state.model.charges >= 0
  })))
  assert.equal(fixed.result._tag, "ReplayMismatch")
})

test("custom generation can exclude internal timer actions while checking restored branches", async () => {
  const actions = Arbitrary.map(Arbitrary.schema(Schema.Boolean), paint => paint ? new Paint() : new Catch({ cell: 1 }))
  const checked = await Effect.runPromise(Property.check(Starfall, {}, {
    seed: "dawn", runs: 8, minTicks: 75, maxTicks: 100, checkpointEvery: 19,
    batch: Property.batch(Starfall, { action: actions, maxActions: 1 }),
    invariant: ({ state, receipts }, previous) => {
      assert.ok(receipts.every(r => r.action._tag === "Paint" || r.action._tag === "Catch"))
      assert.ok(state.model.score >= previous.model.score)
      return state.model.round === Math.floor(state.tick / 36) + 1
    }
  }))
  assert.deepEqual(checked, { _tag: "Passed", runs: 8, discards: 0 })
})

const Switch = Scene.define({
  name: "Switch", clock: Tick.fixed(30), prepared: Schema.Int, input: { enabled: Input.button() },
  model: Schema.Int
}).logic({
  init: $ => $.prepared,
  step: $ => $.model + Number($.input.enabled),
  invariants: { safe: n => n < 4 }
})

test("typed scene invariant failures during initialization and steps are shrinkable", async () => {
  const failed = async (prepared: number) => {
    const { result } = await Effect.runPromise(Effect.flip(Property.check(Switch, {}, { prepared, seed: 1, runs: 30 })))
    assert.equal(result._tag, "Falsified")
    assert.equal(result.failure._tag, "PropertyError")
    const problem = result.failure.error
    assert.ok(problem.cause instanceof Scene.InvariantViolation)
    assert.equal(problem.cause.rule, "safe")
    return problem
  }
  assert.equal((await failed(4)).tick, 0)
  const violation = await failed(3)
  assert.equal(violation.tick, 1)
  assert.equal(violation.phase, "step")
})

test("checkpoint checks detect a restored branch that diverges after loading", async () => {
  let count = 0
  const scene = Scene.define({ name: "Drift", clock: Tick.fixed(60), model: Schema.Int }).logic({
    init: () => 0, step: () => ++count
  })
  const result = await Effect.runPromise(Effect.flip(Property.run(scene, {}, {
    gameSeed: 0, batches: [{}, {}]
  }, { checkpointEvery: 1 })))
  assert.equal(result.phase, "checkpoint")
  assert.equal(result.tick, 2)
  assert.match(result.message, /model/)
})

test("invalid generation settings fail early and a zero-tick scenario only initializes", async () => {
  assert.throws(() => Property.scenarios(Track, { minTicks: 3, maxTicks: 1 }), RangeError)
  assert.throws(() => Property.scenarios(Track, { gameSeed: -1 }), RangeError)
  assert.throws(() => Property.batch(Track, { maxActions: -1 }), RangeError)
  assert.throws(() => Property.check(Track, {}, { checkpointEvery: 0 }), RangeError)
  const check = await Effect.runPromise(Property.check(Track, {}, {
    runs: 4, seed: 9, minTicks: 0, maxTicks: 0, invariant: () => false
  }))
  assert.equal(check.runs, 4)
})
