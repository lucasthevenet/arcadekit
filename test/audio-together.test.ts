/** Sounds that start together: all on one time of the device clock, or none of them. */
import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Layer, Scope } from "effect"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"

const calm = Asset.sound("calm")
const fight = Asset.sound("fight")
const danger = Asset.sound("danger")
const layer = { bus: "music", loop: true }

const found = async () => new Response("ok")

/** Runs with the silent device and hands over what it was asked to play. */
const withAudio = <E>(
  program: (played: Extract<Audio.Trace, { _tag: "Play" }>[]) => Effect.Effect<void, E, Scope.Scope | Asset.Store | Audio.Mixer>,
  audio: Audio.SilentSettings = {}, fetch: (url: string) => Promise<Response> = found
) => {
  const played: Extract<Audio.Trace, { _tag: "Play" }>[] = []
  const trace = (event: Audio.Trace) => { if (event._tag === "Play") played.push(event) }
  return Effect.suspend(() => program(played)).pipe(Effect.provide(Layer.merge(
    Asset.layer({ maxEntries: 0, fetch: url => fetch(String(url)) }), Audio.silent({ ...audio, trace })
  )))
}

const reasonOf = <A, R>(effect: Effect.Effect<A, Audio.AudioError | Asset.LoadError, R>) =>
  Effect.map(Effect.flip(effect), error => error instanceof Audio.AudioError ? error.reason : error._tag)

/** Nothing of a group that failed is left behind. */
const idle = (voices: number) => Effect.gen(function*() {
  const stats = yield* Audio.stats
  assert.equal(stats.voices, voices)
  assert.equal(stats.pending, 0)
  assert.equal((yield* Asset.stats).leases, voices)
})

it.live("a group waits for its slowest sound, starts at one time and then lives as separate voices", () => {
  const slow = Deferred.makeUnsafe<void>()
  return withAudio(played => Effect.gen(function*() {
    const starting = yield* Effect.forkChild(Audio.playTogether([
      { clip: calm, ...layer }, { clip: fight, ...layer, gain: 0 }, { clip: danger, ...layer, gain: 0 }
    ]))
    yield* Effect.sleep(20)
    assert.equal(played.length, 0)
    assert.equal((yield* Audio.stats).pending, 3)
    yield* Deferred.succeed(slow, undefined)
    const [first, second, third] = yield* Fiber.join(starting)

    assert.deepEqual(played.map(e => [e.url, e.options.id, e.options.gain]),
      [["calm", first.id, 1], ["fight", second.id, 0], ["danger", third.id, 0]])
    assert.ok(played[0]!.at! > 0)
    assert.deepEqual(new Set(played.map(e => e.at)).size, 1)
    yield* second.stop
    assert.equal(yield* second.awaitEnd, "stopped")
    yield* idle(2)
  }), {}, async url => {
    if (url === "danger") await Effect.runPromise(Deferred.await(slow))
    return found()
  })
}, 4000)

it.live("a sound on its own starts at once, without a time", () => withAudio(played => Effect.gen(function*() {
  yield* Audio.play(calm, layer)
  yield* Audio.playTogether([{ clip: fight, ...layer }])
  assert.deepEqual(yield* Audio.playTogether([]), [])
  assert.deepEqual(played.map(e => [e.url, "at" in e]), [["calm", false], ["fight", false]])
})), 4000)

it.live("a locked device refuses a group before it loads anything", () => {
  let fetched = 0
  return withAudio(played => Effect.gen(function*() {
    const group = Audio.playTogether([{ clip: calm, ...layer }, { clip: fight, ...layer }])
    assert.equal(yield* reasonOf(group), "suspended")
    assert.equal(fetched, 0)
    yield* Audio.unlock
    yield* group
    assert.equal(played.length, 2)
  }), { suspended: true }, async () => { fetched++; return found() })
}, 4000)

it.live("a device suspended during the load starts none of the group", () => {
  const slow = Deferred.makeUnsafe<void>()
  return withAudio(played => Effect.gen(function*() {
    const starting = yield* Effect.forkChild(
      reasonOf(Audio.playTogether([{ clip: calm, ...layer }, { clip: fight, ...layer }])), { startImmediately: true }
    )
    yield* Audio.suspend
    yield* Deferred.succeed(slow, undefined)
    assert.equal(yield* Fiber.join(starting), "suspended")
    assert.equal(played.length, 0)
    yield* idle(0)
  }), {}, async () => { await Effect.runPromise(Deferred.await(slow)); return found() })
}, 4000)

it.live("one sound that fails to load keeps the whole group silent, and the rest can start without it", () =>
  withAudio(played => Effect.gen(function*() {
    const parts = [{ clip: calm, ...layer }, { clip: fight, ...layer }, { clip: danger, ...layer }]
    assert.equal(yield* reasonOf(Audio.playTogether(parts)), "AssetLoadError")
    assert.equal(played.length, 0)
    yield* idle(0)

    const ready = yield* Effect.filter(parts, ({ clip }) =>
      Effect.isSuccess(Effect.scoped(Audio.prepare(clip))), { concurrency: "unbounded" })
    yield* Audio.playTogether(ready)
    assert.deepEqual(played.map(e => e.url), ["calm", "danger"])
  }), {}, async url => url === "fight" ? new Response(null, { status: 404 }) : found()), 4000)

it.live("a group makes room for all of its sounds or stops nobody", () => withAudio(() => Effect.gen(function*() {
  const old = yield* Audio.play(calm, { ...layer, priority: 1 })
  const guarded = yield* Audio.play(calm, { ...layer, priority: 5 })
  const other = yield* Audio.play(calm, { loop: true, priority: 0 })
  const pair = (priority: number) =>
    Audio.playTogether([{ clip: fight, ...layer, priority }, { clip: danger, ...layer, priority }])

  // Only one of the two could take a slot, so `old` keeps playing.
  assert.equal(yield* reasonOf(pair(3)), "limit")
  yield* idle(3)
  // Voices of the group never take each other's slot, whatever their priority.
  assert.equal(yield* reasonOf(Audio.playTogether([
    { clip: calm, ...layer, priority: 6 }, { clip: fight, ...layer, priority: 7 }, { clip: danger, ...layer, priority: 8 }
  ])), "limit")
  yield* idle(3)

  yield* pair(5)
  assert.equal(yield* old.awaitEnd, "stolen")
  assert.equal(yield* guarded.awaitEnd, "stolen")
  assert.equal((yield* Audio.stats).buses.music?.voices, 2)
  yield* idle(3)

  // The global limit counts as well: the only voice of a lower priority is on another bus.
  yield* Audio.playTogether([{ clip: calm, bus: "ui", loop: true, priority: 4 }, { clip: fight, loop: true, priority: 4 }])
  assert.equal(yield* other.awaitEnd, "stolen")
  yield* idle(4)
  assert.equal(yield* reasonOf(Audio.play(calm, { bus: "ui", priority: 3 })), "limit")
}), { maxVoices: 4, buses: { music: { maxVoices: 2 } } }), 4000)

it.live("the bound on pending sounds counts every sound of a group", () => withAudio(() => Effect.gen(function*() {
  assert.equal(yield* reasonOf(Audio.playTogether([{ clip: calm }, { clip: fight }, { clip: danger }])), "limit")
  const loading = yield* Effect.forkChild(
    Audio.playTogether([{ clip: calm, ...layer }, { clip: fight, ...layer }]), { startImmediately: true }
  )
  assert.equal(yield* reasonOf(Audio.play(danger)), "limit")
  yield* Fiber.join(loading)
  yield* idle(2)
}), { maxPending: 2 }), 4000)

it.live("a device that refuses one start releases the sounds it already took", () => withAudio(() => Effect.gen(function*() {
  const log: string[] = []
  const mixer = yield* Audio.make({
    state: () => "running", nextStart: () => 7, suspend: Effect.void, unlock: Effect.void,
    effects() {}, lowpass() {}, send() {}, impulse: () => Effect.void,
    listener() {}, gain() {}, prepare: () => Effect.void,
    channel: media => Effect.as(
      Effect.addFinalizer(() => Effect.sync(() => { log.push(`release ${media.url}`) })),
      {
        gain() {}, rate() {}, lowpass() {}, spatial() {}, pan() {},
        start: (_, at) => Effect.suspend(() => {
          log.push(`start ${media.url} at ${at}`)
          return media.url === "fight" ? Effect.fail(new Audio.AudioError({ reason: "play" })) : Effect.void
        })
      }
    )
  })
  assert.equal(yield* reasonOf(mixer.playTogether([{ clip: calm }, { clip: fight }])), "play")
  assert.deepEqual(log, ["start calm at 7", "start fight at 7", "release calm", "release fight"])
  assert.equal((yield* mixer.stats).voices, 0)
  yield* idle(0)
})), 4000)

it.live("closing the mixer abandons a group that still loads", () => {
  const started = Deferred.makeUnsafe<void>()
  return withAudio(() => Effect.gen(function*() {
    const lifetime = yield* Scope.make()
    const mixer = yield* Audio.makeSilent().pipe(Scope.provide(lifetime))
    const loading = yield* Effect.forkChild(Effect.exit(mixer.playTogether([{ clip: calm }, { clip: fight }])))
    yield* Deferred.await(started)
    yield* Scope.close(lifetime, Exit.void)
    assert.ok(Exit.isFailure(yield* Fiber.join(loading)))
    assert.equal((yield* mixer.stats).pending, 0)
    yield* idle(0)
  }), {}, url => {
    if (url === "calm") return found()
    Deferred.doneUnsafe(started, Exit.void)
    return new Promise(() => {})
  })
}, 4000)
