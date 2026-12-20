import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Cause, Effect, Exit, Schema } from "effect"
import { Session, Scene, Tick } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Story } from "arcadekit/testing"
import { Lobby, Pause, PauseRun, ReturnHome, Start } from "../examples/relay/relay.ts"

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
const Root = Scene.define({
  name: "Race", model: Schema.String, messages: [Start, PauseRun, ReturnHome],
  mounts: ({ model }) => ({
    lobby: model === "home" && Scene.hosted(Lobby, { props: {} }),
    pause: model === "pause" && Scene.hosted(Pause, { props: {} }),
    race: model !== "home" && model !== "pause" && Scene.hosted(Race, {
      key: model, props: { start: model === "invalid" ? "bad" as never : 4 }
    })
  })
}).logic({
  init: () => "home",
  update: {
    Start: ($, { runId }) => $.set(runId),
    PauseRun: $ => $.set("pause"),
    ReturnHome: $ => $.set("home")
  }
})
const program = Root.pipe(Scene.withPreparation(prepare))

it.live("prepared input is validated before init, shared across ticks, encoded and restored without a fetch", () =>
  Effect.gen(function*() {
    let requests = 0
    const store = yield* Asset.make({ fetch: async () => {
      requests++
      return new Response('{"speed":"9"}')
    }, maxEntries: 0 })
    const game = Race.pipe(Scene.withPreparation(prepare))
    const match = yield* Session.open(game, { start: 2 }).pipe(Effect.provideService(Asset.Store, store))
    const initial = yield* match.read(s => s)
    assert.equal(initial.model.position, 18)
    assert.ok(Object.isFrozen(initial.prepared.track))
    const state = (yield* match.step()).state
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
    const resumed = yield* Session.restore(game, stack).pipe(Effect.provideService(Asset.Store, store))
    assert.deepEqual((yield* resumed.step()).state, Race.step(state).state)
    assert.equal((yield* store.stats).leases, 0)
    assert.equal(requests, 1)
    for (const prepared of [undefined, { track: { speed: 9 } }, { track: { speed: "1", extra: true } }]) {
      const modified = JSON.stringify({ ...JSON.parse(checkpoint), prepared })
      assert.ok((yield* Effect.flip(Race.restore(modified))) instanceof Scene.InvalidCheckpoint)
    }
    assert.ok(!("prepared" in JSON.parse(Lobby.checkpoint(Lobby.initial({})))))
  }), 4000)

it.live("headless stories and single-scene games can supply explicit typed fixtures", () =>
  Effect.gen(function*() {
    const options = { prepared: { track: { speed: 4 } }, seed: 21 }
    const story = yield* Story.make(Race, { start: 3 }, options)
    story.expect({ position: 12 }).step(2).expect({ position: 20 })
    const session = yield* Session.open(Race.pipe(Scene.withPrepared(options.prepared)), { start: 3 }, { seed: options.seed })
    yield* session.step()
    assert.deepEqual((yield* session.step()).state, story.state)
    assert.throws(() => Race.initial({ start: 1 }, { prepared: { track: { speed: "4" } } } as never))
  }), 4000)

it.live("failed preparation preserves the lobby, retry commits on a boundary and exit releases the lease", () =>
  Effect.gen(function*() {
    let calls = 0
    const store = yield* Asset.make({ maxEntries: 0, fetch: async () => {
      calls++
      return new Response(calls === 1 ? '{"speed":null}' : '{"speed":"5"}')
    } })
    const match = yield* Session.open(program, {}).pipe(Effect.provideService(Asset.Store, store))
    const select = (runId: string) => Effect.gen(function*() {
      yield* match.send(Root, new Start({ runId }))
      let snapshot = (yield* match.step()).state
      while (snapshot.pending) {
        assert.equal(snapshot.current.name, "Lobby")
        yield* Effect.sleep(1)
        snapshot = (yield* match.step()).state
      }
      return snapshot
    })
    assert.ok((yield* select("invalid")).lastTransition instanceof Session.TransitionFailed)
    assert.equal(calls, 0)
    const failed = (yield* select("first")).lastTransition
    assert.ok(failed instanceof Session.TransitionFailed)
    const error = Cause.squash(failed.cause)
    assert.ok(error instanceof Asset.LoadError)
    assert.equal(error.stage, "decode")
    assert.equal((yield* match.step()).state.current.name, "Lobby")
    assert.equal((yield* store.stats).leases, 0)
    assert.equal(calls, 1)
    const current = (yield* select("retry")).current
    assert.equal(current.name, "Circuit")
    assert.deepEqual(current.state.model, { position: 20 })
    assert.equal((yield* store.stats).leases, 1)
    yield* match.send(Root, new ReturnHome())
    yield* match.step()
    assert.equal((yield* store.stats).resident, 0)
  }), 4000)

it.live("superseding a pending scene cancels its last download and leaves the old scene playable", () =>
  Effect.gen(function*() {
    const signals: AbortSignal[] = []
    const store = yield* Asset.make({ fetch: (_, { signal }) => new Promise((_, reject) => {
      signals.push(signal)
      signal.addEventListener("abort", () => reject(signal.reason), { once: true })
    }) })
    const match = yield* Session.open(program, {}).pipe(Effect.provideService(Asset.Store, store))
    yield* match.send(Root, new Start({ runId: "loading" }))
    assert.ok((yield* match.step()).state.pending)
    while (!signals.length) yield* Effect.yieldNow
    assert.equal((yield* match.step()).state.current.state.tick, 2)
    yield* match.send(Root, new PauseRun())
    const paused = (yield* match.step()).state
    assert.equal(paused.current.name, "Pause")
    assert.equal(paused.pending, undefined)
    while ((yield* store.stats).loading) yield* Effect.yieldNow
    assert.equal(signals[0]!.aborted, true)
  }), 4000)

it.live("invalid preparation configuration or output fails entry and cleans up resources", () =>
  Effect.gen(function*() {
    const game = Race.pipe(Scene.withPreparation(Scene.resources(Race, () => Effect.void)))
    let closed = 0
    const invalid = Scene.prepare(Race, Effect.gen(function*() {
      yield* Effect.addFinalizer(() => Effect.sync(() => { closed++ }))
      return { track: { speed: 42 }, extra: true }
    }))
    const one = game.pipe(Scene.withPreparation(invalid))
    const two = one.pipe(Scene.withPreparation(invalid))
    // @ts-expect-error Resources alone cannot supply the required prepared data.
    assert.ok(Exit.isFailure(yield* Effect.exit(Session.open(game, { start: 1 }))))
    for (const definition of [one, two]) {
      assert.ok(Exit.isFailure(yield* Effect.exit(Session.open(definition, { start: 1 }))))
    }
    assert.equal(closed, 1)
  }), 4000)
