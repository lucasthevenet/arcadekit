/**
 * Audio driven from the old runtime: `Session.open`, `Scene.withPolicy`, `Scene.withPreparation`,
 * `Scene.resources` and the old Race and WindRelay fixtures. Phase 6 deletes this file with them.
 *
 * The mixer rules these cases lean on stay, and the kernel keeps them in `test/scene-audio.test.ts`
 * (one cue per confirmed event, a replaced scene hearing nothing of its old session, a cue outliving its
 * scene, and a clip that cannot load reporting without stopping the tree), in `test/assets.test.ts`
 * (a load aborted when its scope closes) and in `test/audio.test.ts: one cue per fact, even when the same
 * event object is emitted twice`. A match-owned looping resource and repeated policy registration have no
 * kernel form: see findings 3 and 11 of `design/rendering-api/COVERAGE.md`.
 */
import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Deferred, Effect, Exit, Layer, Schema, Scope } from "effect"
import { Event, Policy, Scene, Session, Tick } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Boost, Boosted, Finished, Race } from "./legacy-race.ts"
import { Start, WindRelay } from "./legacy-relay.ts"

const withAudio = <E>(
  program: Effect.Effect<void, E, Scope.Scope | Asset.Store | Audio.Mixer>,
  audio: Audio.SilentSettings = {}, assets: Asset.Settings = {}
) => program.pipe(
  Effect.provide(Layer.merge(Asset.layer({ maxEntries: 0, ...assets }), Audio.silent(audio)))
)

const sound = Asset.sound("data:audio/wav,clip")

it.live("a confirmed cue is delivered once per fact even for reused event objects and repeated policy registration", () => {
  class Bell extends Event.make("Bell") {}
  const bell = new Bell()
  const Round = Scene.define({
    name: "Round", clock: Tick.fixed(60), model: Schema.Struct({}), events: [Bell]
  }).logic({
    init: () => ({}),
    step: $ => $.emit(bell, bell)
  })
  const cue = Audio.on(Round, Bell, { clip: sound, delivery: "confirmed" })
  const game = Round.pipe(Scene.withPolicy(cue), Scene.withPolicy(cue))
  let played = 0
  return withAudio(Effect.gen(function*() {
    for (let i = 1; i <= 2; i++) {
      const session = yield* Session.open(game, {})
      yield* session.step()
      yield* session.step()
      while (played < i * 4) yield* Effect.sleep(1)
      assert.equal(played, i * 4)
      yield* session.stop
      assert.equal((yield* Asset.stats).leases, 0)
    }
  }), { trace: e => { if (e._tag === "Play") played++ } })
}, 4000)

it.live("a scene loop ends on replacement while a match-owned finish cue lives through results", () => {
  const events: Audio.Trace[] = []
  return withAudio(Effect.gen(function*() {
    const cue = Audio.on(Race, Finished, { clip: sound, bus: "effects" })
    const game = WindRelay.pipe(
      Scene.withPolicy(cue),
      Scene.withPreparation(Scene.resources(Race, () => Audio.play(sound, { loop: true, bus: "music" })))
    )
    const match = yield* Session.open(game, {})
    yield* match.send(WindRelay, new Start({ runId: "one" }))
    while ((yield* match.step()).state.pending) yield* Effect.sleep(1)
    assert.equal((yield* Audio.stats).buses.music?.voices, 1)
    for (let i = 0; i < 100; i++) yield* match.step()
    assert.equal(yield* match.read(s => s.current.name), "Results")
    while (events.filter(e => e._tag === "Play").length < 2) yield* Effect.sleep(1)
    const stats = yield* Audio.stats
    assert.equal(stats.buses.music?.voices, 0)
    assert.equal(stats.buses.effects?.voices, 1)
    yield* match.stop
    assert.equal((yield* Audio.stats).voices, 0)
    assert.equal((yield* Asset.stats).leases, 0)
  }), { durationMs: 60_000, trace: event => events.push(event) })
}, 4000)

it.live("a stalled clip cannot block the next policy and stopping the match aborts the load", () => {
  let aborted = false
  const fetched = Deferred.makeUnsafe<void>()
  const saved = Deferred.makeUnsafe<void>()
  return withAudio(Effect.gen(function*() {
    const cue = Audio.on(Race, Boosted, { clip: sound })
    const save = Policy.on(Race, Boosted).make(() => Deferred.succeed(saved, undefined))
    const session = yield* Session.open(Race.pipe(
      Scene.withPolicy(cue), Scene.withPolicy(save)
    ), { runId: "local" })
    yield* session.send(new Boost())
    yield* session.step()
    yield* Deferred.await(fetched)
    yield* Deferred.await(saved)
    yield* session.stop
    assert.equal(aborted, true)
    assert.equal((yield* Asset.stats).loading, 0)
  }), {}, { fetch: (_, { signal }) => new Promise((_, reject) => {
    Deferred.doneUnsafe(fetched, Exit.void)
    signal.addEventListener("abort", () => { aborted = true; reject(signal.reason) })
  }) })
}, 4000)

it.live("a failed cue reports the error without terminating the match", () => {
  const errors: Array<Asset.LoadError | Audio.AudioError> = []
  return withAudio(Effect.gen(function*() {
    const cue = Audio.on(Race, Boosted, { clip: sound, onError: error => errors.push(error) })
    const session = yield* Session.open(Race.pipe(Scene.withPolicy(cue)), { runId: "local" })
    yield* session.send(new Boost())
    yield* session.step()
    while (!errors.length) yield* Effect.sleep(1)
    assert.ok(errors[0] instanceof Asset.LoadError)
    assert.equal((yield* session.step()).state.tick, 2)
  }), {}, { fetch: async () => new Response(null, { status: 404 }) })
}, 4000)

it.live("policy confirmations match event positions across a scene replacement", () =>
  withAudio(Effect.gen(function*() {
    const received = yield* Deferred.make<Policy.Confirmation>()
    const policy = Policy.on(Race, Boosted).make(({ confirmation }) => Deferred.succeed(received, confirmation))
    const match = yield* Session.open(WindRelay.pipe(Scene.withPolicy(policy)), {})
    yield* match.send(WindRelay, new Start({ runId: "two" }))
    yield* match.step()
    const instance = yield* match.read(s => s.current.id)
    yield* match.send(Race, new Boost())
    yield* match.step()
    assert.deepEqual(yield* Deferred.await(received), { instance, tick: 2, index: 0 })
  })), 4000)

