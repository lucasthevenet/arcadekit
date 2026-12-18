import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { Event, Simulation, Session, Policy, Scene, Tick } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { WebAudio } from "arcadekit/browser"
import { Boost, Boosted, Finished, Race } from "../examples/race.ts"
import { Relay } from "../examples/relay.ts"

const withAudio = <E>(
  program: Effect.Effect<void, E, Scope.Scope | Asset.Store | Audio.Mixer>,
  audio: Audio.SilentSettings = {}, assets: Asset.Settings = {}
) => program.pipe(
  Effect.provide(Layer.merge(Asset.layer({ maxEntries: 0, ...assets }), Audio.silent(audio)))
)

const sound = Asset.sound("data:audio/wav,clip")
const loop = { loop: true }

it.live("one-shots share a leaseable clip, release on end and finish even without a device", () =>
  withAudio(Effect.gen(function*() {
    yield* Audio.prepare(sound)
    const held = yield* Audio.play(sound, loop)
    const shot = yield* Audio.play(sound)
    assert.equal((yield* Asset.stats).resident, 1)
    assert.equal((yield* Asset.stats).leases, 3)
    assert.equal(yield* shot.awaitEnd, "ended")
    assert.equal((yield* Asset.stats).leases, 2)
    yield* held.stop
    yield* held.stop
    assert.equal(yield* held.awaitEnd, "stopped")
    assert.equal((yield* Audio.stats).voices, 0)
    assert.equal((yield* Asset.stats).leases, 1)
  })), 4000)

it.live("voice controls, spatial listener and scope cleanup reach the driver exactly once", () => {
  const log: Audio.Trace[] = []
  return withAudio(Effect.gen(function*() {
    const scope = yield* Scope.make()
    const voice = yield* Audio.play(sound, { ...loop, pan: -1, rate: 2 }).pipe(Scope.provide(scope))
    yield* voice.pan(0.5)
    yield* voice.spatial({ x: 1, y: 2 })
    yield* Audio.listener({ x: 4, y: 3, z: 10 })
    yield* voice.fade(0, 300)
    yield* Scope.close(scope, Exit.void)
    assert.equal(yield* voice.awaitEnd, "released")
    yield* voice.pan(1)
    assert.deepEqual(log.filter(e => e._tag !== "Bus").map(e => e._tag),
      ["Play", "Pan", "Position", "Listener", "Fade", "Release"])
    assert.equal((yield* Asset.stats).leases, 0)
  }), { trace: event => log.push(event) })
}, 4000)

it.live("voice admission respects bus and global limits, steals oldest ties and protects higher priority voices", () =>
  withAudio(Effect.gen(function*() {
    const first = yield* Audio.play(sound, { ...loop, priority: 4 })
    const music = yield* Audio.stream("/theme", { ...loop, bus: "music", priority: 1 })
    const denied = yield* Effect.flip(Audio.play(sound, { ...loop, priority: 2 }))
    assert.ok(denied instanceof Audio.AudioError)
    assert.equal(denied.reason, "limit")
    assert.equal((yield* Asset.stats).leases, 1)
    const second = yield* Audio.play(sound, { ...loop, priority: 4 })
    assert.equal(yield* first.awaitEnd, "stolen")
    yield* Audio.play(sound, { ...loop, bus: "ui", priority: 4 })
    assert.equal(yield* music.awaitEnd, "stolen")
    yield* Audio.stream("/dialog", { ...loop, bus: "voice", priority: 4 })
    assert.equal(yield* second.awaitEnd, "stolen")
    const stats = yield* Audio.stats
    assert.equal(stats.voices, 2)
    assert.equal(stats.buses.voice?.voices, 1)
    assert.equal((yield* Asset.stats).leases, 1)
  }), { maxVoices: 2, buses: { effects: { maxVoices: 1 } } }), 4000)

it.live("mix snapshots, mute and overlapping ducks preserve the newest gain when scopes close", () =>
  withAudio(Effect.gen(function*() {
    const music = Audio.bus("music")
    const gain = Effect.map(Audio.stats, stats => stats.buses.music!.gain)
    yield* Audio.snapshot({ music: 0.8, ui: 0.6 }, 100)
    yield* Effect.scoped(Effect.gen(function*() {
      yield* Audio.duck("music", 0.5, 80)
      assert.equal(yield* gain, 0.4)
      yield* Effect.scoped(Effect.gen(function*() {
        yield* Audio.duck("music", 0.25)
        yield* music.fade(0.4, 200)
        assert.equal(yield* gain, 0.1)
        yield* music.mute(true)
        assert.equal(yield* gain, 0)
      }))
      assert.equal(yield* gain, 0)
      yield* music.mute(false)
      assert.equal(yield* gain, 0.2)
    }))
    assert.equal(yield* gain, 0.4)
  })), 4000)

it.live("music crossfades between clips and streams and a missing replacement keeps the current track", () => {
  const log: Audio.Trace[] = []
  return withAudio(Effect.gen(function*() {
    const music = yield* Audio.music
    const first = yield* music.transition(sound, { fadeMs: 0 })
    const missing = yield* Effect.flip(music.transition(Asset.sound("missing")))
    assert.ok(missing instanceof Asset.LoadError)
    assert.equal((yield* Audio.stats).voices, 1)
    const next = yield* music.transition("/radio", { fadeMs: 10 })
    assert.equal(yield* first.awaitEnd, "stopped")
    assert.equal((yield* Asset.stats).leases, 0)
    assert.deepEqual(log.filter(e => e._tag === "Fade"), [
      { _tag: "Fade", id: next.id, gain: 1, ms: 10 },
      { _tag: "Fade", id: first.id, gain: 0, ms: 10 }
    ])
    yield* music.stop
    assert.equal(yield* next.awaitEnd, "stopped")
  }), { trace: event => log.push(event) },
  { fetch: async url => url === "missing" ? new Response(null, { status: 404 }) : new Response("ok") })
}, 4000)

it.live("the gesture helper unlocks on first interaction and removes its listeners", () =>
  withAudio(Effect.gen(function*() {
    const target = new EventTarget()
    yield* WebAudio.unlockOn(target)
    const failure = yield* Effect.flip(Audio.play(sound))
    assert.ok(failure instanceof Audio.AudioError)
    assert.equal(failure.reason, "suspended")
    target.dispatchEvent(new globalThis.Event("pointerdown"))
    assert.equal((yield* Audio.stats).state, "running")
    yield* Audio.suspend
    target.dispatchEvent(new globalThis.Event("keydown"))
    assert.equal((yield* Audio.stats).state, "suspended")
    yield* Audio.unlock
    yield* Audio.play(sound)
  }), { suspended: true }), 4000)

it.live("Web Audio reports a typed initialization failure on a headless host", () => Effect.gen(function*() {
  const error = yield* Effect.flip(Effect.scoped(WebAudio.make()))
  assert.equal(error.reason, "unavailable")
}))

it.live("a confirmed cue is delivered once per fact even for reused event objects and repeated policy registration", () => {
  class Bell extends Event.make("Bell") {}
  const bell = new Bell()
  const Round = Scene.define({
    name: "Round", clock: Tick.fixed(60), model: Schema.Struct({}), events: [Bell]
  }).logic({
    init: () => ({}),
    step: $ => { $.record(bell); return $.record(bell) },
    evolve: { Bell: m => m }
  })
  const cue = Audio.on(Round, Bell, { clip: sound, delivery: "confirmed" })
  const game = Simulation.fromScene(Round).pipe(Simulation.withPolicy(cue), Simulation.withPolicy(cue))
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
    const game = Relay.pipe(
      Simulation.withPolicy(cue),
      Simulation.withPreparation(Scene.resources(Race, () => Audio.play(sound, { loop: true, bus: "music" })))
    )
    const match = yield* Session.open(game, {})
    const enter = yield* match.transition(Scene.replace(Race, { runId: "one" }))
    yield* enter.awaitReady
    yield* match.step()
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
    const session = yield* Session.open(Simulation.fromScene(Race).pipe(
      Simulation.withPolicy(cue), Simulation.withPolicy(save)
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
    const session = yield* Session.open(Simulation.fromScene(Race).pipe(Simulation.withPolicy(cue)), { runId: "local" })
    yield* session.send(new Boost())
    yield* session.step()
    while (!errors.length) yield* Effect.sleep(1)
    assert.ok(errors[0] instanceof Asset.LoadError)
    assert.equal((yield* session.step()).state.tick, 2)
  }), {}, { fetch: async () => new Response(null, { status: 404 }) })
}, 4000)

it.live("music.stop also cancels the outgoing side of an unfinished crossfade", () =>
  withAudio(Effect.gen(function*() {
    const music = yield* Audio.music
    const first = yield* music.transition("/intro", { fadeMs: 0 })
    const second = yield* music.transition("/loop", { fadeMs: 60_000 })
    assert.equal((yield* Audio.stats).voices, 2)
    yield* music.stop
    assert.equal((yield* Audio.stats).voices, 0)
    assert.equal(yield* first.awaitEnd, "stopped")
    assert.equal(yield* second.awaitEnd, "stopped")
  })), 4000)

it.live("pending loads are bounded and mixer shutdown releases another scope's pending lease", () => {
  const started = Deferred.makeUnsafe<void>()
  let aborted = false
  return withAudio(Effect.gen(function*() {
    const lifetime = yield* Scope.make()
    const mixer = yield* Audio.makeSilent({ maxPending: 1 }).pipe(Scope.provide(lifetime))
    const loading = yield* Effect.forkChild(Effect.exit(mixer.play(sound)))
    yield* Deferred.await(started)
    const error = yield* Effect.flip(mixer.play(sound))
    assert.ok(error instanceof Audio.AudioError)
    assert.equal(error.reason, "limit")
    assert.equal((yield* mixer.stats).pending, 1)
    yield* Scope.close(lifetime, Exit.void)
    assert.ok(Exit.isFailure(yield* Fiber.join(loading)))
    assert.equal(aborted, true)
    assert.equal((yield* mixer.stats).pending, 0)
    assert.equal((yield* Asset.stats).leases, 0)
  }), {}, { fetch: (_, { signal }) => new Promise((_, reject) => {
    Deferred.doneUnsafe(started, Exit.void)
    signal.addEventListener("abort", () => { aborted = true; reject(signal.reason) })
  }) })
}, 4000)

it.live("failed preparation and failed playback release partial work in a live caller scope", () =>
  withAudio(Effect.gen(function*() {
    let released = 0
    const owner = yield* Scope.make()
    const driver: Audio.Driver = {
      state: () => "running", suspend: Effect.void, unlock: Effect.void,
      listener() {}, gain() {},
      prepare: () => Effect.fail(new Audio.AudioError({ reason: "decode" })),
      channel: () => Effect.gen(function*() {
        yield* Effect.addFinalizer(() => Effect.sync(() => { released++ }))
        return {
          gain() {}, spatial() {}, pan() {},
          start: () => Effect.fail(new Audio.AudioError({ reason: "play" }))
        }
      })
    }
    const mixer = yield* Audio.make(driver).pipe(Scope.provide(owner))
    const failure = yield* Effect.flip(mixer.prepare(sound))
    assert.ok(failure instanceof Audio.AudioError)
    assert.equal(failure.reason, "decode")
    assert.equal((yield* Asset.stats).leases, 0)
    const failedStart = yield* Effect.flip(mixer.play(sound))
    assert.ok(failedStart instanceof Audio.AudioError)
    assert.equal(failedStart.reason, "play")
    assert.equal(released, 1)
    assert.equal((yield* Asset.stats).leases, 0)
    assert.equal((yield* mixer.stats).voices, 0)
    yield* Scope.close(owner, Exit.void)
    assert.equal((yield* Effect.flip(mixer.unlock)).reason, "closed")
  })), 4000)

it.live("policy confirmations match event positions across a scene replacement", () =>
  withAudio(Effect.gen(function*() {
    const received = yield* Deferred.make<Policy.Confirmation>()
    const policy = Policy.on(Race, Boosted).make(({ confirmation }) => Deferred.succeed(received, confirmation))
    const match = yield* Session.open(Relay.pipe(Simulation.withPolicy(policy)), {})
    const enter = yield* match.transition(Scene.replace(Race, { runId: "two" }))
    yield* match.step()
    yield* enter.awaitCommitted
    const instance = yield* match.read(s => s.current.id)
    yield* match.send(Race, new Boost())
    yield* match.step()
    assert.deepEqual(yield* Deferred.await(received), { instance, tick: 2, index: 0 })
  })), 4000)
