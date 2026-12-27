/** Property tests over a game: what is generated, how a failure shrinks, and what a restore is held to. */
import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Arbitrary, Effect, Option, Schema } from "effect"
import { Input, Message, Node, Player, Session } from "arcadekit"
import { Property } from "arcadekit/testing"

const Pad = Input.actions("Run", {
  Go: Input.button([Input.key("KeyG")]),
  Steer: Input.axis([Input.keys("KeyA", "KeyD")], { steps: 4 }),
  Dash: Input.choice({ by: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9 })) })
})
class Close extends Message.authority("Close") {}
class Dashed extends Message.make("Dashed", { by: Player.Id }) {}

class Runner extends Node.Service<Runner>()("Runner", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    const dashes = yield* Node.state(0), presses = yield* Node.state(0), held = yield* Node.state(0)
    yield* Node.connect(Player.of(player).pressed(Pad.Dash), ({ by }) =>
      Effect.andThen(dashes.update(n => n + by), Node.announce(new Dashed({ by: player }))))
    yield* Node.connect(Player.of(player).pressed(Pad.Go), () => presses.update(n => n + 1))
    yield* Node.process(Effect.flatMap(Player.of(player).read(Pad), ({ Go }) => held.update(n => n + Number(Go))))
    return { score: Effect.all({ dashes: dashes.get, presses: presses.get, held: held.get }) }
  })
}) {}
class Track extends Node.Service<Track>()("Track", {
  make: Effect.fnUntraced(function*(_: { readonly laps: number }) {
    const runners = yield* Node.group("Runners", Runner)
    yield* Node.connect(Player.joined, ({ id: player }) => runners.spawn({ player }))
    yield* Node.connect(Node.told(Close), () => runners.free())
    return {
      score: (player: string) => Effect.flatMap(runners.find(it => it.player === player), Option.match({
        onNone: () => Effect.succeed({ dashes: 0, presses: 0, held: 0 }), onSome: runner => runner.score
      }))
    }
  })
}) {}
const Tracks = Node.simulation(Track, { input: [Pad], accepts: [Close], emits: [Dashed] })
const props = { laps: 1 }

it.effect("generates only declared choices, legal controls and the seed it is given", () => Effect.gen(function*() {
  const cases = Property.scenarios(Tracks, { minTicks: 16, maxTicks: 16, simulationSeed: 0xffff_ffff })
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
      for (const { held = {}, chosen = [] } of Object.values(tick)) {
        counts.add(chosen.length)
        for (const [action, value] of Object.entries(held)) {
          if (action === Pad.Go.id) assert.equal(value, true)
          else bends.add(Number(value))
        }
        for (const { id, data } of chosen) assert.deepEqual([id, Object.keys(data as object)], [Pad.Dash.id, ["by"]])
      }
    }
    const end = yield* Property.run(Tracks, scenario, { props, checkpointEvery: 4 })
    assert.equal(end.tick, 16)
    for (const player of ["0", "1"]) {
      const turns = scenario.ticks.map(tick => tick[player]!)
      const down = turns.map(turn => turn.held?.[Pad.Go.id] === true)
      const score = end.read(track => track.score(player))
      // A press is the tick a control goes down, and every choice reaches the one runner of its player.
      // A runner joins in the first tick, where it hears every press, and processes from the second one on.
      assert.equal(score.held, down.slice(1).filter(Boolean).length)
      assert.equal(score.presses, down.filter((now, i) => now && !down[i - 1]).length)
      const chosen = turns.flatMap(turn => turn.chosen ?? [])
      assert.equal(score.dashes, chosen.reduce((sum, { data }) => sum + (data as { readonly by: number }).by, 0))
      presses += score.presses
      dashes += score.dashes
    }
  }
  assert.ok(presses > 0 && dashes > 0)
  assert.deepEqual(counts, new Set([0, 1, 2]))
  assert.ok(bends.size > 3 && [...bends].every(bend => Number.isInteger(bend * 4) && Math.abs(bend) <= 1))
}))

it.effect("shrinks a failure to a single choice and replays it with the original tick and cause", () => Effect.gen(function*() {
  const check = (replay?: string) => Effect.flip(Property.check(Tracks, {
    props, seed: 19, runs: 60, maxTicks: 45, ...(replay && { replay }),
    invariant: now => assert.equal(now.read(track => track.score("1")).dashes, 0)
  }))
  const error = yield* check()
  const result = error.result
  assert.ok(error instanceof Property.Failure)
  assert.equal(result._tag, "Falsified")
  assert.ok(result.shrinks > 0)
  assert.match(error.message, /Track invariant failed at tick 1/)
  assert.ok(error.message.includes(result.replay))
  assert.equal(result.shrunkInput.ticks.length, 1)
  assert.deepEqual(result.shrunkInput.ticks[0], {
    "0": { held: {}, chosen: [] }, "1": { held: {}, chosen: [Pad.Dash({ by: 1 })] }
  })
  const replay = (yield* check(result.replay)).result
  assert.equal(replay._tag, "Falsified")
  assert.deepEqual(replay.shrunkInput, result.shrunkInput)
  const violation = yield* Effect.flip(Property.run(Tracks, result.shrunkInput, {
    props, invariant: now => assert.equal(now.read(track => track.score("1")).dashes, 0)
  }))
  assert.equal(violation.phase, "invariant")
  assert.equal(violation.tick, 1)
  assert.ok(violation.cause instanceof assert.AssertionError)
  const fixed = yield* Effect.flip(Property.check(Tracks, {
    props, maxTicks: 45, replay: result.replay, invariant: now => now.read(track => track.score("1")).dashes >= 0
  }))
  assert.equal(fixed.result._tag, "ReplayMismatch")
}))

it.effect("takes generated choices of the caller's own and shows a rule the commit before", () => Effect.gen(function*() {
  const choice = Arbitrary.map(Arbitrary.schema(Schema.Boolean), () => Pad.Dash({ by: 2 }))
  let emitted = 0
  const checked = yield* Property.check(Tracks, {
    props, seed: "dawn", runs: 8, minTicks: 30, maxTicks: 40, checkpointEvery: 7, roster: ["0"],
    turn: Property.turns(Tracks, { choice, maxChoices: 1 }),
    invariant(now, before) {
      assert.equal(now.tick, before.tick + 1)
      assert.ok(now.emitted.length <= 1)
      emitted += now.emitted.length
      const dashes = ({ read }: typeof now) => read(track => track.score("0")).dashes
      return dashes(now) === dashes(before) + 2 * now.emitted.length
    }
  })
  assert.deepEqual(checked, { _tag: "Passed", runs: 8, discards: 0 })
  assert.ok(emitted > 0)
}))

class Fuse extends Node.Service<Fuse>()("Fuse", {
  make: Effect.fnUntraced(function*({ start }: { readonly start: number }) {
    const burnt = yield* Node.state(start)
    yield* Node.process(Effect.gen(function*() {
      const { Go } = yield* Player.anyone.read(Pad)
      if (Go) yield* burnt.update(n => n + 1)
      if ((yield* burnt.get) > 3) throw new RangeError("burnt out")
    }))
    if (start > 3) throw new RangeError("burnt out")
  })
}) {}

it.effect("shrinks a game that fails by itself, at the start and in a tick", () => Effect.gen(function*() {
  const failed = (start: number) => Effect.gen(function*() {
    const Fuses = Node.simulation(Fuse, { input: [Pad] })
    const { result } = yield* Effect.flip(Property.check(Fuses, { props: { start }, seed: 1, runs: 30 }))
    assert.equal(result._tag, "Falsified")
    assert.equal(result.failure._tag, "PropertyError")
    const problem = result.failure.error
    assert.ok(problem.cause instanceof Session.NodeFailed)
    assert.equal(problem.cause.message, "Fuse: burnt out")
    return problem
  })
  const first = yield* failed(4)
  assert.deepEqual([first.tick, first.phase], [0, "initial"])
  const later = yield* failed(3)
  assert.deepEqual([later.tick, later.phase], [1, "step"])
}))

it.effect("finds a restored copy that diverges after loading", () => Effect.gen(function*() {
  let count = 0
  class Drift extends Node.Service<Drift>()("Drift", {
    make: Effect.fnUntraced(function*() {
      const at = yield* Node.state(0)
      yield* Node.process(Effect.suspend(() => at.set(++count)))
    })
  }) {}
  const result = yield* Effect.flip(Property.run(Node.simulation(Drift), { seed: 0, roster: ["0"], ticks: [{}, {}] }, {
    checkpointEvery: 1
  }))
  assert.equal(result.phase, "checkpoint")
  assert.equal(result.tick, 2)
  assert.match(result.message, /diverged at .*"cells",0/)
}))

it.effect("fails early on bad settings, and a case of no ticks only makes the game", () => Effect.gen(function*() {
  assert.throws(() => Property.scenarios(Tracks, { minTicks: 3, maxTicks: 1 }), RangeError)
  assert.throws(() => Property.scenarios(Tracks, { simulationSeed: -1 }), RangeError)
  assert.throws(() => Property.turns(Tracks, { maxChoices: -1 }), RangeError)
  assert.throws(() => Property.check(Tracks, { props, checkpointEvery: 0 }), RangeError)
  const checked = yield* Property.check(Tracks, {
    props, runs: 4, seed: 9, minTicks: 0, maxTicks: 0, invariant: () => false
  })
  assert.equal(checked.runs, 4)
}))
