import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer, Scope } from "effect"
import { TestClock } from "effect/testing"
import { Message, Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { WebAudio } from "arcadekit/browser"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

const withAudio = <E>(
  program: Effect.Effect<void, E, Scope.Scope | Asset.Store | Audio.Mixer>,
  audio: Audio.SilentSettings = {}, assets: Asset.Settings = {}
) => program.pipe(
  Effect.provide(Layer.merge(Asset.layer({ maxEntries: 0, ...assets }), Audio.silent(audio)))
)

const sound = Asset.sound("data:audio/wav,clip")
const loop = { loop: true }

function gestureDevice(unlock: (attempt: number) => Effect.Effect<void, Audio.AudioError>, state: Audio.State = "suspended") {
  const log = { attempts: 0, played: [] as string[] }
  const layer = Layer.effect(Audio.Mixer, Audio.make({
    state: () => state, nextStart: () => 0, suspend: Effect.void, listener() {}, gain() {}, prepare: () => Effect.void,
    effects() {}, lowpass() {}, send() {}, impulse: () => Effect.void,
    unlock: Effect.suspend(() => Effect.andThen(unlock(++log.attempts), Effect.sync(() => { state = "running" }))),
    channel: media => Effect.succeed({
      gain() {}, rate() {}, lowpass() {}, spatial() {}, pan() {}, start: () => Effect.sync(() => { log.played.push(media.url) })
    })
  }))
  return { log, layer }
}
const gesture = (target: EventTarget, name = "pointerdown") => Effect.andThen(
  Effect.sync(() => target.dispatchEvent(new globalThis.Event(name))), Effect.sleep(5)
)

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
    yield* voice.rate(1.5, 200)
    yield* voice.lowpass(800, 100)
    yield* voice.spatial({ x: 1, y: 2 })
    yield* Audio.listener({ x: 4, y: 3, z: 10 })
    yield* voice.fade(0, 300)
    yield* Scope.close(scope, Exit.void)
    assert.equal(yield* voice.awaitEnd, "released")
    yield* voice.pan(1)
    yield* voice.rate(1, 0)
    yield* voice.lowpass(20_000, 0)
    assert.deepEqual(log.filter(e => e._tag !== "Bus").map(e => e._tag),
      ["Play", "Pan", "Rate", "Filter", "Position", "Listener", "Fade", "Release"])
    assert.deepEqual(log.filter(e => e._tag === "Rate" || e._tag === "Filter"), [
      { _tag: "Rate", id: voice.id, rate: 1.5, ms: 200 },
      { _tag: "Filter", id: voice.id, frequency: 800, ms: 100 }
    ])
    assert.equal((yield* Asset.stats).leases, 0)
  }), { trace: event => log.push(event) })
}, 4000)

it.live("a driver gets a cutoff to start with only when the options have one, and values out of range are refused", () => {
  const log: Audio.Trace[] = []
  return withAudio(Effect.gen(function*() {
    const voice = yield* Audio.play(sound, loop)
    yield* Audio.play(sound, { ...loop, lowpass: 400 })
    const played = log.flatMap(e => e._tag === "Play" ? [e.options] : [])
    assert.ok(!("lowpass" in played[0]!))
    assert.equal(played[1]!.lowpass, 400)
    const wrong = [
      voice.rate(0, 10), voice.rate(-1, 10), voice.rate(Infinity, 10), voice.rate(1, -1),
      // Too large and too small for the 32 bits of a device.
      voice.rate(1e39, 10), voice.rate(1e-46, 10), voice.fade(1e39, 10),
      voice.lowpass(0, 10), voice.lowpass(NaN, 10), voice.lowpass(500, -1), Audio.play(sound, { lowpass: 0 })
    ]
    for (const action of wrong) {
      const exit = yield* Effect.exit(action)
      assert.ok(Exit.isFailure(exit))
      assert.match(String(exit.cause), /RangeError/)
    }
    assert.ok(log.every(e => e._tag !== "Rate" && e._tag !== "Filter"))
  }), { trace: event => log.push(event) })
}, 4000)

it.effect("without a device a one-shot ends earlier or later as its speed changes", () =>
  Effect.gen(function*() {
    const voice = yield* Audio.play(sound)
    // 400 ms pass at normal speed and 200 ms at half of it. The 500 ms that are left take 250 ms at double speed.
    yield* TestClock.adjust(400)
    yield* voice.rate(0.5, 0)
    yield* TestClock.adjust(200)
    yield* voice.rate(1, 0)
    yield* voice.rate(2, 100)
    yield* TestClock.adjust(249)
    assert.equal((yield* Audio.stats).voices, 1)
    yield* TestClock.adjust(1)
    assert.equal(yield* voice.awaitEnd, "ended")
  }).pipe(Effect.provide(Layer.merge(Asset.layer(), Audio.silent({ durationMs: 1000 })))), 4000)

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

it.live("a title screen starts its current track once, on the first gesture that unlocks the device", () => {
  const { layer, log } = gestureDevice(attempt =>
    attempt === 1 ? Effect.fail(new Audio.AudioError({ reason: "device" })) : Effect.void)
  return Effect.gen(function*() {
    const target = new EventTarget()
    const errors: string[] = []
    const music = yield* Audio.music
    let track = "/a"
    const ready = yield* WebAudio.unlockOn(target, error => errors.push(error.reason))
    yield* Effect.forkScoped(Effect.andThen(ready, Effect.suspend(() => music.transition(track))))
    track = "/b"
    yield* gesture(target)
    assert.deepEqual(errors, ["device"])
    assert.deepEqual(log.played, [])
    yield* gesture(target)
    assert.deepEqual(log.played, ["/b"])
    yield* gesture(target, "keydown")
    yield* gesture(target, "click")
    assert.deepEqual(log.played, ["/b"])
    assert.deepEqual(errors, ["device"])
  }).pipe(Effect.provide(layer))
}, 4000)

it.live("an unlock that never settles does not block the next gesture", () => {
  const { layer } = gestureDevice(attempt => attempt === 1 ? Effect.never : Effect.void)
  return Effect.gen(function*() {
    const target = new EventTarget()
    const ready = yield* WebAudio.unlockOn(target)
    yield* gesture(target)
    assert.equal((yield* Audio.stats).state, "suspended")
    yield* gesture(target, "click")
    assert.equal((yield* Audio.stats).state, "running")
    yield* ready
  }).pipe(Effect.provide(layer))
}, 4000)

it.live("a running device is ready without a gesture and gestures leave it alone", () => {
  const { layer, log } = gestureDevice(() => Effect.void, "running")
  return Effect.gen(function*() {
    const target = new EventTarget()
    yield* yield* WebAudio.unlockOn(target)
    yield* gesture(target)
    assert.equal(log.attempts, 0)
  }).pipe(Effect.provide(layer))
}, 4000)

it.live("closing the scope before the device unlocks never notifies a waiter outside it", () => {
  const settle = Deferred.makeUnsafe<void>()
  const { layer, log } = gestureDevice(() => Deferred.await(settle))
  return Effect.gen(function*() {
    const target = new EventTarget()
    let notified = 0
    const open = Effect.gen(function*() {
      const scope = yield* Scope.make()
      const ready = yield* WebAudio.unlockOn(target).pipe(Scope.provide(scope))
      yield* Effect.forkScoped(Effect.andThen(ready, Effect.sync(() => { notified++ })))
      return scope
    })
    yield* Scope.close(yield* open, Exit.void)
    yield* gesture(target)
    assert.equal(log.attempts, 0)
    const inFlight = yield* open
    yield* gesture(target)
    assert.equal(log.attempts, 1)
    yield* Scope.close(inFlight, Exit.void)
    yield* Deferred.succeed(settle, undefined)
    yield* gesture(target)
    assert.equal(notified, 0)
    assert.equal((yield* Audio.stats).state, "suspended")
  }).pipe(Effect.provide(layer))
}, 4000)

it.live("Web Audio reports a typed initialization failure on a headless host", () => Effect.gen(function*() {
  const error = yield* Effect.flip(Effect.scoped(WebAudio.make()))
  assert.equal(error.reason, "unavailable")
}))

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
      state: () => "running", nextStart: () => 0, suspend: Effect.void, unlock: Effect.void,
      listener() {}, gain() {},
      effects() {}, lowpass() {}, send() {}, impulse: () => Effect.void,
      prepare: () => Effect.fail(new Audio.AudioError({ reason: "decode" })),
      channel: () => Effect.gen(function*() {
        yield* Effect.addFinalizer(() => Effect.sync(() => { released++ }))
        return {
          gain() {}, rate() {}, lowpass() {}, spatial() {}, pan() {},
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

it.live("one cue per fact, even when the same event object is announced twice", () => {
  class Bell extends Message.make("Bell") {}
  // One instance, announced twice in the same tick: a cue follows the fact, not the object.
  const ring = Node.announce(new Bell())
  class Round extends Node.Service<Round>()("Round", { make: () => Node.process(Effect.andThen(ring, ring)) }) {}
  class Hall extends Node.Service<Hall>()("Hall", {
    make: Effect.fnUntraced(function*() {
      const match = yield* Session.add("Round", Session.local(Node.simulation(Round, { emits: [Bell] })))
      yield* Node.connect(match.heard(Bell), () => Node.fork(Audio.cue(sound)))
    })
  }) {}
  let played = 0
  const device = Audio.silent({ trace: event => { if (event._tag === "Play") played++ } })
  return Effect.scoped(Effect.gen(function*() {
    const story = yield* Story.run(Browser.node(Hall, h => h.p("")))
    yield* story.tick()
    yield* story.tick()
    while (played < 4) yield* Effect.sleep(1)
    // Two facts a tick, two cues a tick: the second announcement of the same object is its own fact.
    yield* Effect.sleep(50)
    assert.equal(played, 4)
    yield* story.tick()
    while (played < 6) yield* Effect.sleep(1)
    yield* Effect.sleep(50)
    assert.equal(played, 6)
  })).pipe(Effect.provide(Layer.merge(Asset.layer(), device)))
}, 10_000)

