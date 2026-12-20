import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Arbitrary, Effect, Schema } from "effect"
import { Input, Scene, Tick } from "arcadekit"
import { Property } from "arcadekit/testing"
import { Dash, Track } from "../examples/multiplayer/multiplayer.ts"
import { Boost, Race } from "../examples/race/race.ts"
import { Catch, Paint, Starfall } from "../examples/timers/timers.ts"

it.effect("arbitraries follow the scene's message classes, legal controls and supplied seed", () => Effect.gen(function*() {
  const cases = Property.scenarios(Track, { minTicks: 16, maxTicks: 16, gameSeed: 0xffff_ffff })
  const sample = Arbitrary.sampleEffect(cases, { seed: 29, count: 12, size: 25 })
  const scenarios = yield* sample
  assert.deepEqual(scenarios, yield* sample)
  const counts = new Set<number>()
  for (const scenario of scenarios) {
    assert.equal(scenario.gameSeed, 0xffff_ffff)
    assert.equal(scenario.batches.length, 16)
    for (const batch of scenario.batches) {
      assert.deepEqual(Input.sample(Track.spec.input, batch.input), { ...batch.input })
      counts.add(batch.messages!.length)
      for (const message of batch.messages!) assert.ok(message.message instanceof Dash && message.player.slot === 0)
    }
    const end = yield* Property.run(Track, {}, scenario, { checkpointEvery: 4 })
    assert.equal(end.tick, 16)
    assert.equal(end.randomSeed, scenario.gameSeed)
  }
  assert.deepEqual(counts, new Set([0, 1, 2]))
}))

it.effect("a falsification shrinks to a single message and replays with the original tick and cause", () => Effect.gen(function*() {
  const invariant = (frame: Scene.Frame<typeof Race.spec>) => assert.equal(frame.state.model.charges, 2)
  const check = (replay?: string) => Effect.flip(Property.check(Race, { runId: "r8" }, {
    seed: 19, runs: 60, maxTicks: 45, invariant, ...(replay && { replay })
  }))
  const error = yield* check()
  const result = error.result
  assert.ok(error instanceof Property.Failure)
  assert.equal(result._tag, "Falsified")
  assert.ok(result.shrinks > 0)
  assert.match(error.message, /Race invariant failed at tick 1/)
  assert.ok(error.message.includes(result.replay))
  assert.equal(result.shrunkInput.batches.length, 1)
  assert.deepEqual(result.shrunkInput.batches[0]!.messages, [new Boost()])
  const replay = (yield* check(result.replay)).result
  assert.equal(replay._tag, "Falsified")
  assert.deepEqual(replay.shrunkInput, result.shrunkInput)
  const violation = yield* Effect.flip(
    Property.run(Race, { runId: "r8" }, result.shrunkInput, { invariant })
  )
  assert.equal(violation.phase, "invariant")
  assert.equal(violation.tick, 1)
  assert.ok(violation.cause instanceof assert.AssertionError)
  const fixed = yield* Effect.flip(Property.check(Race, { runId: "r8" }, {
    maxTicks: 45, replay: result.replay, invariant: frame => frame.state.model.charges >= 0
  }))
  assert.equal(fixed.result._tag, "ReplayMismatch")
}))

it.effect("custom generation can exclude internal timer messages while checking restored branches", () => Effect.gen(function*() {
  const messages = Arbitrary.map(Arbitrary.schema(Schema.Boolean), paint => paint ? new Paint() : new Catch({ cell: 1 }))
  const checked = yield* Property.check(Starfall, {}, {
    seed: "dawn", runs: 8, minTicks: 75, maxTicks: 100, checkpointEvery: 19,
    batch: Property.batch(Starfall, { message: messages, maxMessages: 1 }),
    invariant: ({ state, receipts }, previous) => {
      assert.ok(receipts.every(r => r.message._tag === "Paint" || r.message._tag === "Catch"))
      assert.ok(state.model.score >= previous.model.score)
      return state.model.round === Math.floor(state.tick / 36) + 1
    }
  })
  assert.deepEqual(checked, { _tag: "Passed", runs: 8, discards: 0 })
}))

const Switch = Scene.define({
  name: "Switch", clock: Tick.fixed(30), prepared: Schema.Int, input: Input.layout({ enabled: Input.button() }),
  model: Schema.Int
}).logic({
  init: $ => $.prepared,
  step: $ => $.model + Number($.input.enabled),
  invariants: { safe: n => n < 4 }
})

it.effect("typed scene invariant failures during initialization and steps are shrinkable", () => Effect.gen(function*() {
  const failed = (prepared: number) => Effect.gen(function*() {
    const { result } = yield* Effect.flip(Property.check(Switch, {}, { prepared, seed: 1, runs: 30 }))
    assert.equal(result._tag, "Falsified")
    assert.equal(result.failure._tag, "PropertyError")
    const problem = result.failure.error
    assert.ok(problem.cause instanceof Scene.InvariantViolation)
    assert.equal(problem.cause.rule, "safe")
    return problem
  })
  assert.equal((yield* failed(4)).tick, 0)
  const violation = yield* failed(3)
  assert.equal(violation.tick, 1)
  assert.equal(violation.phase, "step")
}))

it.effect("checkpoint checks detect a restored branch that diverges after loading", () => Effect.gen(function*() {
  let count = 0
  const scene = Scene.define({ name: "Drift", clock: Tick.fixed(60), model: Schema.Int }).logic({
    init: () => 0, step: () => ++count
  })
  const result = yield* Effect.flip(Property.run(scene, {}, {
    gameSeed: 0, batches: [{}, {}]
  }, { checkpointEvery: 1 }))
  assert.equal(result.phase, "checkpoint")
  assert.equal(result.tick, 2)
  assert.match(result.message, /model/)
}))

it.effect("invalid generation settings fail early and a zero-tick scenario only initializes", () => Effect.gen(function*() {
  assert.throws(() => Property.scenarios(Track, { minTicks: 3, maxTicks: 1 }), RangeError)
  assert.throws(() => Property.scenarios(Track, { gameSeed: -1 }), RangeError)
  assert.throws(() => Property.batch(Track, { maxMessages: -1 }), RangeError)
  assert.throws(() => Property.check(Track, {}, { checkpointEvery: 0 }), RangeError)
  const check = yield* Property.check(Track, {}, {
    runs: 4, seed: 9, minTicks: 0, maxTicks: 0, invariant: () => false
  })
  assert.equal(check.runs, 4)
}))
