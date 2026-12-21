import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Clock, Effect, Exit, Fiber, Layer, Random, Ref, Schema, Stream } from "effect"
import { Rpc } from "effect/rpc"
import { Player as Id, Tick } from "arcadekit"
import { Arena, Sprint } from "../examples/players/arena.ts"
import { Race as OriginalRace } from "../examples/race/race.ts"
import { Continue, PauseRun, ReturnHome, Start, WindRelay as OriginalRelay } from "../examples/relay/relay.ts"
import * as Player from "../prototypes/cluster/src/Player.ts"
import * as Scene from "../prototypes/cluster/src/Scene.ts"
import * as Simulation from "../prototypes/cluster/src/Simulation.ts"
import * as State from "../prototypes/cluster/src/State.ts"
import { CoolingDown, Race, RaceLayer } from "../prototypes/cluster/games/race.ts"
import { Course, Relay, RelayLayer } from "../prototypes/cluster/games/relay.ts"
import { WindRelay } from "../prototypes/cluster/games/wind-relay-protocol.ts"
import { WindRelayLayer } from "../prototypes/cluster/games/wind-relay.ts"

const simulation = Simulation.layer.pipe(Layer.provide(Simulation.layerConfig({ clock: Tick.fixed(30), seed: 17 })))
const relayLayer = RelayLayer.pipe(Layer.provide(Layer.succeed(Course, { length: 30 })), Layer.provideMerge(simulation))
const treeLayer = Layer.mergeAll(WindRelayLayer, RaceLayer).pipe(Layer.provideMerge(simulation))

/** Queue a request, run one tick and return the answer. */
const during = <A, E, R>(request: Effect.Effect<A, E, R>, frame?: Simulation.Frame) => Effect.gen(function*() {
  const { step } = yield* Simulation.Simulation
  const fiber = yield* Effect.forkChild(request, { startImmediately: true })
  yield* step(frame)
  return yield* Effect.exit(Fiber.join(fiber))
})
const seats = (members: readonly (string | null)[], absent = -1): readonly Id.Status[] => members.map((id, slot) =>
  id !== null && slot !== absent
    ? { slot, member: Id.Id.make(id), present: true }
    : { slot, member: id === null ? null : Id.Id.make(id), present: false })
const move = (tick: number, slot: number) => Math.cos((tick + slot * 3) / 10)

it.effect("the relay matches today's engine through sprints, a disconnect and a replacement", () => Effect.gen(function*() {
  const names = ["ada", "ben", "cyd", "dee"]
  let players = seats(names)
  let original = Arena.initial({ length: 30 }, { players })
  const relay = (yield* Relay.client)("heat-1")
  const { step } = yield* Simulation.Simulation
  yield* during(relay.GetStandings(), { roster: players })
  const laps: unknown[] = [], expected: unknown[] = []
  yield* Effect.forkChild(Stream.runForEach(relay.Laps(), lap => Effect.sync(() => { laps.push(lap) })), { startImmediately: true })
  yield* step()
  yield* Effect.yieldNow
  original = Arena.step(Arena.step(original).state).state
  for (let tick = 0; tick < 400; tick++) {
    if (tick === 100) players = seats(names, 2)
    if (tick === 120) players = seats(["ada", "ben", null, "dee"])
    if (tick === 140) players = seats(["ada", "ben", "eve", "dee"])
    const present = players.flatMap(player => player.present ? [player] : [])
    const sprinters = present.filter(({ slot }) => (tick + slot) % 7 === 0)
    const requests = yield* Effect.forEach(sprinters, ({ member }) =>
      Effect.forkChild(relay.Sprint().pipe(Player.as(member)), { startImmediately: true }))
    yield* step({ roster: players, controls: Object.fromEntries(present.map(({ member, slot }) => [member, { move: move(tick, slot) }])) })
    const frame = Arena.step(original, {
      roster: players, players: players.map(({ slot, present }) => present ? {
        input: { move: move(tick, slot) }, commands: sprinters.some(p => p.slot === slot) ? [new Sprint()] : []
      } : undefined)
    })
    // Today's request says it was processed. This one says whether the runner sprinted.
    for (const request of requests) {
      const exit = yield* Effect.exit(Fiber.join(request))
      assert.ok(Exit.isSuccess(exit) || /Resting/.test(String(exit.cause)))
    }
    original = frame.state
    expected.push(...frame.events.map(({ slot, member }) => ({ slot, member })))
    const standings = yield* Effect.map(Simulation.Simulation, s => s.snapshot).pipe(Effect.flatten)
    assert.deepEqual(standings.instances[0]!.values[0], original.model)
    assert.equal(standings.tick, original.tick)
  }
  yield* Effect.yieldNow
  assert.ok(expected.length > 20)
  assert.deepEqual(laps, expected)
}).pipe(Effect.provide(relayLayer)))

it.effect("the race and its parent match today's scene tree across a pause", () => Effect.gen(function*() {
  const relay = (yield* WindRelay.client)("home")
  let original = OriginalRelay.initial({})
  yield* during(relay.GetScreen())
  const script: Record<number, readonly [Effect.Effect<void, unknown>, Start | PauseRun | Continue | ReturnHome]> = {
    3: [relay.Start({ runId: "r1" }), new Start({ runId: "r1" })],
    20: [relay.SetPaused({ paused: true }), new PauseRun()],
    40: [relay.SetPaused({ paused: false }), new Continue()],
    140: [relay.ReturnHome(), new ReturnHome()]
  }
  let results = 0
  for (let tick = 1; tick < 150; tick++) {
    const [request, message] = script[tick] ?? []
    if (request) assert.ok(Exit.isSuccess(yield* during(request)))
    else yield* Effect.flatMap(Simulation.Simulation, s => s.step())
    original = OriginalRelay.step(original, { messages: message ? [message] : [] }).state
    const { instances } = yield* Effect.flatMap(Simulation.Simulation, s => s.snapshot)
    const screen = instances[0]!.values[0] as { _tag: string; ticks?: number }
    assert.equal(screen._tag, original.model._tag, `tick ${tick}`)
    if (screen._tag === "Results") {
      assert.deepEqual(screen, original.model)
      results++
    }
  }
  assert.ok(results > 0)
}).pipe(Effect.provide(treeLayer)))

it.effect("a refused boost fails with a typed error and matches the original cooldown", () => Effect.gen(function*() {
  const race = (yield* Race.client)("r1")
  yield* during(race.Begin({ parent: "home" }))
  assert.deepEqual(yield* during(race.Boost()), Exit.succeed({ readyAt: 31 }))
  const refused = yield* during(race.Boost().pipe(Effect.catchTag("CoolingDown", error => Effect.succeed(error))))
  assert.ok(Exit.isSuccess(refused) && refused.value instanceof CoolingDown && refused.value.remaining === 29)
  assert.equal(OriginalRace.spec.events.length, 5) // three of these five are refusals
}).pipe(Effect.provide(treeLayer)))

it.effect("late input rewinds a prediction, and feeds publish confirmed ticks once", () => Effect.gen(function*() {
  const relay = (yield* Relay.client)("heat-1")
  const sim = yield* Simulation.Simulation
  yield* during(relay.GetStandings(), { roster: seats(["ada", "ben"]) })
  const laps: unknown[] = []
  yield* Effect.forkChild(Stream.runForEach(relay.Laps(), lap => Effect.sync(() => { laps.push(lap) })), { startImmediately: true })
  yield* sim.step()
  yield* Effect.yieldNow
  const base = yield* sim.snapshot
  const late = (tick: number) => ({ controls: { ada: { move: 1 }, ben: { move: tick === 5 ? -1 : 1 } } })
  for (let tick = 0; tick < 35; tick++) yield* sim.predict({ controls: { ada: { move: 1 }, ben: { move: 1 } } })
  yield* Effect.yieldNow
  assert.deepEqual(laps, [])
  yield* sim.rewind(base)
  const frames: Simulation.Frame[] = []
  for (let tick = 0; tick < 35; tick++) frames.push(yield* sim.step(late(tick)))
  yield* Effect.yieldNow
  assert.equal(laps.length, 2)
  const corrected = yield* sim.checkpoint
  yield* sim.rewind(base)
  for (const frame of frames) yield* sim.predict(frame)
  assert.equal(yield* sim.checkpoint, corrected)
  yield* sim.restore(corrected)
  assert.equal(yield* sim.checkpoint, corrected)
}).pipe(Effect.provide(relayLayer)))

class Broke extends Schema.TaggedError<Broke>()("Broke", {}) {}
const Lab = Scene.make("Lab", [
  Rpc.make("Spend", { error: Broke }), Rpc.make("Roll", { success: Schema.Array(Schema.Finite) }),
  Rpc.make("Nap"), Rpc.make("Count", { success: Schema.Struct({ kept: Schema.Int, leaked: Schema.Int }) })
])
const lab = Lab.toLayer(Effect.gen(function*() {
  const kept = yield* State.make("kept", { schema: Schema.Int, initial: 0 })
  const leaked = yield* Ref.make(0)
  yield* Scene.onTick(Effect.andThen(Ref.update(kept, n => n + 1), Ref.update(leaked, n => n + 1)))
  return Lab.of({
    Spend: () => Effect.andThen(Ref.set(kept, 1000), new Broke()),
    Roll: () => Effect.all([Random.next, Effect.map(Clock.currentTimeMillis, Number)]),
    Nap: () => Effect.sleep("1 second"),
    Count: () => Effect.all({ kept: Ref.get(kept), leaked: Ref.get(leaked) })
  })
})).pipe(Layer.provideMerge(simulation))

it.effect("failed requests undo their writes and Effect's Random and Clock replay", () => Effect.gen(function*() {
  const client = (yield* Lab.client)("a")
  const sim = yield* Simulation.Simulation
  yield* during(client.Count())
  assert.ok(Exit.isFailure(yield* during(client.Spend())))
  assert.deepEqual(yield* during(client.Count()), Exit.succeed({ kept: 1, leaked: 1 }))
  const base = yield* sim.snapshot
  const first = yield* during(client.Roll())
  yield* sim.rewind(base)
  assert.deepEqual(yield* during(client.Roll()), first)
}).pipe(Effect.provide(lab)))

it.effect("nothing in the types stops a handler from escaping the simulation", () => Effect.gen(function*() {
  const client = (yield* Lab.client)("a")
  const sim = yield* Simulation.Simulation
  yield* during(client.Count())
  const base = yield* sim.snapshot
  for (let i = 0; i < 5; i++) yield* sim.predict()
  yield* sim.rewind(base)
  // A plain Ref compiles, then survives the rewind and desynchronizes.
  assert.deepEqual(yield* during(client.Count()), Exit.succeed({ kept: 0, leaked: 5 }))
  // Suspending compiles too. It is caught when the tick runs.
  const tick = (yield* sim.snapshot).tick
  yield* Effect.forkChild(Effect.exit(client.Nap()), { startImmediately: true })
  const exit = yield* Effect.exit(sim.step())
  assert.ok(Exit.isFailure(exit) && /cannot sleep/.test(String((exit.cause.reasons[0] as { error?: { cause: unknown } }).error?.cause)))
  assert.equal((yield* sim.snapshot).tick, tick)
}).pipe(Effect.provide(lab)))

export const contracts = () => {
  // @ts-expect-error Boost must answer with readyAt
  Race.of({ Boost: () => Effect.succeed("fast"), Begin: () => Effect.void, SetPaused: () => Effect.void, GetDistance: () => Effect.succeed(1) })
  // @ts-expect-error an undeclared error
  Lab.toLayer({ Spend: () => Effect.fail("no"), Roll: () => Effect.succeed([]), Nap: () => Effect.void, Count: () => Effect.succeed({ kept: 0, leaked: 0 }) })
  // The Course requirement stays on the layer. Sender and Activation are removed.
  const layer: Layer.Layer<never, never, Course | Simulation.Simulation> = RelayLayer
  return layer
}
