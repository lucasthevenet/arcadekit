/** Property tests over a kernel simulation: what is generated, how a failure shrinks, and what a restore is held to. */
import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Arbitrary, Effect, Schema } from "effect"
import { Actions, Event, Message, Player, Scene } from "arcadekit"
import { SceneProperty } from "arcadekit/testing"

const Pad = Actions.actions("dash", {
  go: Actions.button([Actions.key("KeyG")]),
  steer: Actions.axis([Actions.keys("KeyA", "KeyD")], { steps: 4 })
})
class Dash extends Message.player("Dash", { input: { by: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9 })) } }) {}
class Tire extends Message.make("Tire") {}
class Close extends Message.authority("Close") {}
class Dashed extends Event.make("Dashed", { by: Player.Id }) {}

const Runner = Scene.simulation({
  name: "Runner", key: Player.Id,
  model: Schema.Struct({ dashes: Schema.Int, presses: Schema.Int, held: Schema.Int, bend: Schema.Finite }),
  messages: [Dash, Tire], events: [Dashed], input: { go: Pad.go, steer: Pad.steer }
})
const RunnerLogic = Runner.logic({
  init: () => ({ dashes: 0, presses: 0, held: 0, bend: 0 }),
  update: { Dash: ($, { by }) => $.evolve({ dashes: n => n + by }).emit(new Dashed({ by: $.player })), Tire: $ => $ },
  press: { go: $ => $.evolve({ presses: n => n + 1 }) },
  step: $ => $.evolve({ held: n => n + Number($.input.go), bend: $.input.steer })
})
const Track = Scene.simulation({ name: "Track", props: Schema.Struct({ laps: Schema.Int }), messages: [Close] })
const TrackLogic = Track.logic({
  children: ({ players }) => ({ runners: players.map(key => Scene.child(RunnerLogic, { key })) }),
  update: { Close: $ => $ }
})
const props = { laps: 1 }
const [zero, one] = [Player.Id.make("0"), Player.Id.make("1")]

it.effect("generates only declared player messages, legal controls and the seed it is given", () => Effect.gen(function*() {
  const cases = SceneProperty.scenarios(TrackLogic, {
    scenes: [Track, Runner], minTicks: 16, maxTicks: 16, simulationSeed: 0xffff_ffff
  })
  const sample = Arbitrary.sampleEffect(cases, { seed: 29, count: 12, size: 25 })
  const scenarios = yield* sample
  assert.deepEqual(scenarios, yield* sample)
  const counts = new Set<number>(), bends = new Set<number>()
  let presses = 0, dashes = 0
  for (const scenario of scenarios) {
    assert.equal(scenario.seed, 0xffff_ffff)
    assert.equal(scenario.ticks.length, 16)
    for (const tick of scenario.ticks) {
      assert.deepEqual(Object.keys(tick), ["0", "1"])
      for (const { held = {}, messages = [] } of Object.values(tick)) {
        counts.add(messages.length)
        for (const [action, value] of Object.entries(held)) {
          if (action === Pad.go.id) assert.equal(value, true)
          else bends.add(Number(value))
        }
        for (const post of messages) assert.ok(post.scene === "Runner" && post.message instanceof Dash)
      }
    }
    const end = yield* SceneProperty.run(TrackLogic, scenario, { props, checkpointEvery: 4 })
    assert.equal(end.tick, 16)
    for (const [member, player] of [["0", zero], ["1", one]] as const) {
      const turns = scenario.ticks.map(tick => tick[member]!)
      const down = turns.map(turn => turn.held?.[Pad.go.id] === true)
      const model = end.model(Runner, player)!
      // A press is the tick a control goes down, and every message reaches the one runner its sender owns.
      assert.equal(model.held, down.filter(Boolean).length)
      assert.equal(model.presses, down.filter((now, i) => now && !down[i - 1]).length)
      const sent = turns.flatMap(turn => turn.messages ?? [])
      assert.equal(model.dashes, sent.reduce((sum, { message }) => sum + (message instanceof Dash ? message.by : 0), 0))
      presses += model.presses
      dashes += model.dashes
    }
  }
  assert.ok(presses > 0 && dashes > 0)
  assert.deepEqual(counts, new Set([0, 1, 2]))
  assert.ok(bends.size > 3 && [...bends].every(bend => Number.isInteger(bend * 4) && Math.abs(bend) <= 1))
}))

it.effect("shrinks a failure to a single message and replays it with the original tick and cause", () => Effect.gen(function*() {
  const invariant = (now: SceneProperty.Look) => assert.equal(now.model(Runner, one)!.dashes, 0)
  const check = (replay?: string) => Effect.flip(SceneProperty.check(TrackLogic, {
    props, scenes: [Runner], seed: 19, runs: 60, maxTicks: 45, invariant, ...(replay && { replay })
  }))
  const error = yield* check()
  const result = error.result
  assert.ok(error instanceof SceneProperty.Failure)
  assert.equal(result._tag, "Falsified")
  assert.ok(result.shrinks > 0)
  assert.match(error.message, /Track invariant failed at tick 1/)
  assert.ok(error.message.includes(result.replay))
  assert.equal(result.shrunkInput.ticks.length, 1)
  assert.deepEqual(result.shrunkInput.ticks[0], {
    "0": { held: {}, messages: [] }, "1": { held: {}, messages: [{ scene: "Runner", message: new Dash({ by: 1 }) }] }
  })
  const replay = (yield* check(result.replay)).result
  assert.equal(replay._tag, "Falsified")
  assert.deepEqual(replay.shrunkInput, result.shrunkInput)
  const violation = yield* Effect.flip(SceneProperty.run(TrackLogic, result.shrunkInput, { props, invariant }))
  assert.equal(violation.phase, "invariant")
  assert.equal(violation.tick, 1)
  assert.ok(violation.cause instanceof assert.AssertionError)
  const fixed = yield* Effect.flip(SceneProperty.check(TrackLogic, {
    props, scenes: [Runner], maxTicks: 45, replay: result.replay, invariant: now => now.model(Runner, one)!.dashes >= 0
  }))
  assert.equal(fixed.result._tag, "ReplayMismatch")
}))

it.effect("takes generated messages of the caller's own and shows a rule the commit before", () => Effect.gen(function*() {
  const post = Arbitrary.map(Arbitrary.schema(Schema.Boolean),
    (): SceneProperty.Post => ({ scene: "Runner", message: new Dash({ by: 2 }) }))
  let emitted = 0
  const checked = yield* SceneProperty.check(TrackLogic, {
    props, seed: "dawn", runs: 8, minTicks: 30, maxTicks: 40, checkpointEvery: 7, roster: ["0"],
    turn: SceneProperty.turns(TrackLogic, { scenes: [Runner], post, maxMessages: 1 }),
    invariant(now, before) {
      assert.equal(now.tick, before.tick + 1)
      assert.ok(now.events.length <= 1)
      emitted += now.events.length
      return now.model(Runner, zero)!.dashes === (before.model(Runner, zero)?.dashes ?? 0) + 2 * now.events.length
    }
  })
  assert.deepEqual(checked, { _tag: "Passed", runs: 8, discards: 0 })
  assert.ok(emitted > 0)
}))

const Switch = Scene.simulation({
  name: "Switch", props: Schema.Struct({ start: Schema.Int }), model: Schema.Struct({ on: Schema.Int }),
  input: { go: Pad.go }, invariants: { Safe: ({ model }) => model.on < 4 }
})
const SwitchLogic = Switch.logic({
  init: $ => ({ on: $.props.start }), step: $ => $.evolve({ on: n => n + Number($.input.go) })
})

it.effect("shrinks a rule the scene itself declares, at the start and in a tick", () => Effect.gen(function*() {
  const failed = (start: number) => Effect.gen(function*() {
    const { result } = yield* Effect.flip(SceneProperty.check(SwitchLogic, { props: { start }, seed: 1, runs: 30 }))
    assert.equal(result._tag, "Falsified")
    assert.equal(result.failure._tag, "PropertyError")
    const problem = result.failure.error
    assert.ok(problem.cause instanceof Scene.InvariantViolation)
    assert.equal(problem.cause.rule, "Safe")
    return problem
  })
  const first = yield* failed(4)
  assert.deepEqual([first.tick, first.phase], [0, "initial"])
  const later = yield* failed(3)
  assert.deepEqual([later.tick, later.phase], [1, "step"])
}))

it.effect("finds a restored copy that diverges after loading", () => Effect.gen(function*() {
  let count = 0
  const Drift = Scene.simulation({ name: "Drift", model: Schema.Struct({ count: Schema.Int }) })
  const DriftLogic = Drift.logic({ init: () => ({ count: 0 }), step: $ => $.set({ count: ++count }) })
  const result = yield* Effect.flip(SceneProperty.run(DriftLogic, { seed: 0, roster: ["0"], ticks: [{}, {}] }, {
    checkpointEvery: 1
  }))
  assert.equal(result.phase, "checkpoint")
  assert.equal(result.tick, 2)
  assert.match(result.message, /model/)
}))

it.effect("fails early on bad settings, and a case of no ticks only runs init", () => Effect.gen(function*() {
  assert.throws(() => SceneProperty.scenarios(TrackLogic, { minTicks: 3, maxTicks: 1 }), RangeError)
  assert.throws(() => SceneProperty.scenarios(TrackLogic, { simulationSeed: -1 }), RangeError)
  assert.throws(() => SceneProperty.turns(TrackLogic, { maxMessages: -1 }), RangeError)
  assert.throws(() => SceneProperty.check(TrackLogic, { props, checkpointEvery: 0 }), RangeError)
  const checked = yield* SceneProperty.check(TrackLogic, {
    props, runs: 4, seed: 9, minTicks: 0, maxTicks: 0, invariant: () => false
  })
  assert.equal(checked.runs, 4)
}))
