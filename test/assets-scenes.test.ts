import { strict as assert } from "node:assert"
import { test } from "node:test"
import { Cause, Effect, Exit, Schema, type Scope } from "effect"
import { Game, Scene, Tick } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Story } from "arcadekit/testing"
import { Lobby, Pause } from "../examples/relay.ts"

const run = <E>(program: Effect.Effect<void, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(program).pipe(Effect.timeout("4 seconds")))

const Track = Schema.Struct({ speed: Schema.NumberFromString })
const Race = Scene.define({
  name: "Circuit", clock: Tick.fixed(60),
  props: Schema.Struct({ start: Schema.Int }),
  prepared: Schema.Struct({ track: Track }),
  model: Schema.Struct({ position: Schema.Int })
}).logic({
  init: $ => ({ position: $.props.start * $.prepared.track.speed }),
  step: $ => $.evolve({ position: value => value + $.prepared.track.speed })
})
const track = Asset.json("/track", Track)
const prepare = Scene.prepare(Race, ({ props }) => Effect.gen(function*() {
  assert.ok(Object.isFrozen(props))
  return { track: yield* Asset.acquire(track) }
}))
const program = Game.make({ name: "Race", initial: Lobby, scenes: [Lobby, Race, Pause] }).pipe(
  Game.withPreparation(prepare)
)

test("prepared input is validated before init, shared across ticks, encoded and restored without a fetch", () =>
  run(Effect.gen(function*() {
    let requests = 0
    const store = yield* Asset.make({ fetch: async () => {
      requests++
      return new Response('{"speed":"9"}')
    }, maxEntries: 0 })
    const game = Game.make({ name: "Solo", initial: Race, scenes: [Race] }).pipe(Game.withPreparation(prepare))
    const match = yield* Game.open(game, { start: 2 }).pipe(Effect.provideService(Asset.Store, store))
    const initial = yield* match.read(s => s.current.state)
    assert.equal(initial.model.position, 18)
    assert.ok(Object.isFrozen(initial.prepared.track))
    const state = (yield* match.step()).state.current.state
    assert.equal(state.prepared, initial.prepared)
    assert.equal(state.model.position, 27)
    assert.equal((yield* store.stats).leases, 1)
    const checkpoint = Race.checkpoint(state)
    const stack = yield* match.checkpoint
    assert.deepEqual(JSON.parse(checkpoint).prepared, { track: { speed: "9" } })
    yield* match.stop
    assert.equal((yield* store.stats).resident, 0)
    const restored = yield* Race.restore(checkpoint)
    assert.ok(Object.isFrozen(restored.prepared.track))
    assert.deepEqual(Race.step(restored), Race.step(state))
    const resumed = yield* Game.restore(game, stack).pipe(Effect.provideService(Asset.Store, store))
    assert.deepEqual((yield* resumed.step()).state.current.state, Race.step(state).state)
    assert.equal((yield* store.stats).leases, 0)
    assert.equal(requests, 1)
    for (const prepared of [undefined, { track: { speed: 9 } }, { track: { speed: "1", extra: true } }]) {
      const modified = JSON.stringify({ ...JSON.parse(checkpoint), prepared })
      assert.ok((yield* Effect.flip(Race.restore(modified))) instanceof Scene.InvalidCheckpoint)
    }
    assert.ok(!("prepared" in JSON.parse(Lobby.checkpoint(Lobby.initial({})))))
  })))

test("headless stories and single-scene games can supply explicit typed fixtures", () =>
  run(Effect.gen(function*() {
    const options = { prepared: { track: { speed: 4 } }, seed: 21 }
    const story = yield* Story.make(Race, { start: 3 }, options)
    story.expect({ position: 12 }).step(2).expect({ position: 20 })
    const session = yield* Game.open(Game.fromScene(Race, options), { start: 3 })
    yield* session.step()
    assert.deepEqual((yield* session.step()).state, story.state)
    assert.throws(() => Race.initial({ start: 1 }, { prepared: { track: { speed: "4" } } } as never))
  })))

test("failed preparation preserves the lobby, retry commits on a boundary and pop releases the lease", () =>
  run(Effect.gen(function*() {
    let calls = 0
    const store = yield* Asset.make({ maxEntries: 0, fetch: async () => {
      calls++
      return new Response(calls === 1 ? '{"speed":null}' : '{"speed":"5"}')
    } })
    const match = yield* Game.open(program, {}).pipe(Effect.provideService(Asset.Store, store))
    const invalid = yield* match.transition(Scene.push(Race, { start: "bad" } as never))
    assert.ok((yield* Effect.flip(invalid.awaitReady)) instanceof Game.TransitionFailed)
    assert.equal(calls, 0)
    const move = Scene.push(Race, { start: 4 })
    const first = yield* match.transition(move)
    const failed = yield* Effect.flip(first.awaitReady)
    assert.ok(failed instanceof Game.TransitionFailed)
    const error = Cause.squash(failed.cause)
    assert.ok(error instanceof Asset.LoadError)
    assert.equal(error.stage, "decode")
    assert.equal((yield* match.step()).state.current.name, "Lobby")
    assert.equal((yield* store.stats).leases, 0)
    const retry = yield* match.transition(move)
    yield* retry.awaitReady
    assert.equal(yield* match.read(s => s.current.name), "Lobby")
    const current = (yield* match.step()).state.current
    yield* retry.awaitCommitted
    assert.equal(current.name, "Circuit")
    assert.deepEqual(current.state.model, { position: 20 })
    assert.equal((yield* store.stats).leases, 1)
    const back = yield* match.transition(Scene.pop())
    yield* match.step()
    yield* back.awaitCommitted
    assert.equal((yield* store.stats).resident, 0)
  })))

test("superseding a pending scene cancels its last download and leaves the old scene playable", () =>
  run(Effect.gen(function*() {
    const signals: AbortSignal[] = []
    const store = yield* Asset.make({ fetch: (_, { signal }) => new Promise((_, reject) => {
      signals.push(signal)
      signal.addEventListener("abort", () => reject(signal.reason), { once: true })
    }) })
    const match = yield* Game.open(program, {}).pipe(Effect.provideService(Asset.Store, store))
    const move = yield* match.transition(Scene.replace(Race, { start: 0 }))
    while (!signals.length) yield* Effect.yieldNow
    assert.equal((yield* match.step()).state.current.state.tick, 1)
    const pause = yield* match.transition(Scene.push(Pause, {}))
    assert.ok((yield* Effect.flip(move.awaitReady)) instanceof Game.Superseded)
    assert.equal((yield* match.step()).state.current.name, "Pause")
    yield* pause.awaitCommitted
    while ((yield* store.stats).loading) yield* Effect.yieldNow
    assert.equal(signals[0]!.aborted, true)
  })))

test("invalid preparation configuration or output fails entry and cleans up resources", () =>
  run(Effect.gen(function*() {
    const game = Game.make({ name: "Solo", initial: Race, scenes: [Race] })
    let closed = 0
    const invalid = Scene.prepare(Race, Effect.gen(function*() {
      yield* Effect.addFinalizer(() => Effect.sync(() => { closed++ }))
      return { track: { speed: 42 }, extra: true }
    }))
    const one = game.pipe(Game.withPreparation(invalid))
    const two = one.pipe(Game.withPreparation(invalid))
    for (const definition of [game, one, two]) {
      assert.ok(Exit.isFailure(yield* Effect.exit(Game.open(definition, { start: 1 }))))
    }
    assert.equal(closed, 1)
  })))
