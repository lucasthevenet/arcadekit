/** Effects of a bus are data: what the mixer asks of a device for them, seen through the silent one. */
import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Exit, Fiber, Layer, Scope } from "effect"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"

const impulse = Asset.sound("hall.wav")
const hall = { reverb: { impulse } }

const withAudio = <E>(
  program: (log: Audio.Trace[]) => Effect.Effect<void, E, Scope.Scope | Asset.Store | Audio.Mixer>,
  audio: Audio.SilentSettings = {}, fetch: () => Promise<Response> = async () => new Response("ok")
) => {
  const log: Audio.Trace[] = []
  return Effect.suspend(() => program(log)).pipe(Effect.provide(Layer.merge(
    Asset.layer({ maxEntries: 0, fetch }), Audio.silent({ ...audio, trace: event => log.push(event) })
  )))
}

it.live("a bus without effects asks the device for its gain and nothing else", () => withAudio(log => Effect.gen(function*() {
  yield* Audio.bus("music").fade(0.4, 200)
  yield* Audio.bus("music").mute(true)
  yield* Audio.bus("music").mute(false)
  yield* Effect.scoped(Audio.duck("music", 0.5, 80))
  yield* Audio.bus("ui").prepare
  assert.deepEqual(log, [
    { _tag: "Bus", bus: "master", gain: 1, ms: 0 },
    { _tag: "Bus", bus: "music", gain: 0.8, ms: 0 },
    { _tag: "Bus", bus: "music", gain: 0.4, ms: 200 },
    { _tag: "Bus", bus: "music", gain: 0, ms: 0 },
    { _tag: "Bus", bus: "music", gain: 0.4, ms: 0 },
    { _tag: "Bus", bus: "music", gain: 0.2, ms: 80 },
    { _tag: "Bus", bus: "music", gain: 0.4, ms: 80 },
    { _tag: "Bus", bus: "ui", gain: 1, ms: 0 }
  ])
}), { buses: { music: { gain: 0.8 } } }), 4000)

it.live("settings reach the device complete, and every bus has its effects before another one sends to it", () =>
  withAudio(log => Effect.sync(() => {
    assert.deepEqual(log, [
      { _tag: "Effects", bus: "master", effects: {
        compressor: { threshold: -24, knee: 30, ratio: 12, attackMs: 3, releaseMs: 250 }
      } },
      { _tag: "Bus", bus: "master", gain: 1, ms: 0 },
      { _tag: "Bus", bus: "steps", gain: 0.5, ms: 0 },
      { _tag: "Lowpass", bus: "steps", frequency: 4000, ms: 0 },
      { _tag: "Effects", bus: "hall", effects: { reverb: { impulse, wet: 1, dry: 0 } } },
      { _tag: "Bus", bus: "hall", gain: 1, ms: 0 },
      { _tag: "Bus", bus: "voices", gain: 1, ms: 0 },
      { _tag: "Send", bus: "steps", to: "hall", gain: 0.3, ms: 0 },
      { _tag: "Send", bus: "voices", to: "hall", gain: 0.1, ms: 0 }
    ])
  }), { buses: {
    steps: { gain: 0.5, lowpass: 4000, sends: { hall: 0.3 } }, hall, master: { compressor: {} },
    voices: { sends: { hall: 0.1 } }
  } }), 4000)

it.live("a filter and a send fade on their own and leave gain, mute and ducks alone", () => withAudio(log => Effect.gen(function*() {
  const music = Audio.bus("music")
  log.length = 0
  yield* Effect.scoped(Effect.gen(function*() {
    yield* Audio.duck("music", 0.5)
    yield* music.lowpass(500, 250)
    yield* music.send("hall", 0.6, 800)
    assert.equal((yield* Audio.stats).buses.music?.gain, 0.4)
  }))
  yield* music.lowpass(20_000)
  yield* Audio.bus("new").lowpass(300, 100)
  assert.deepEqual(log, [
    { _tag: "Bus", bus: "music", gain: 0.4, ms: 0 },
    { _tag: "Lowpass", bus: "music", frequency: 500, ms: 250 },
    { _tag: "Send", bus: "music", to: "hall", gain: 0.6, ms: 800 },
    { _tag: "Bus", bus: "music", gain: 0.8, ms: 0 },
    { _tag: "Lowpass", bus: "music", frequency: 20_000, ms: 0 },
    { _tag: "Bus", bus: "new", gain: 1, ms: 0 },
    { _tag: "Lowpass", bus: "new", frequency: 300, ms: 100 }
  ])
}), { buses: { music: { gain: 0.8 }, hall } }), 4000)

it.live("a reverb gets its impulse response from an asset, also on a locked device, and a failed load can be tried again", () => {
  let missing = true
  return withAudio(log => Effect.gen(function*() {
    const impulses = () => log.filter(event => event._tag === "Impulse")
    const error = yield* Effect.flip(Audio.bus("hall").prepare)
    assert.ok(error instanceof Asset.LoadError)
    assert.equal(impulses().length, 0)
    missing = false
    yield* Audio.bus("hall").prepare
    assert.deepEqual(impulses(), [{ _tag: "Impulse", bus: "hall", url: "hall.wav" }])
    // The device keeps what it needs, so the file may leave the cache.
    assert.equal((yield* Asset.stats).leases, 0)
  }), { suspended: true, buses: { hall } }, async () => new Response("ok", { status: missing ? 404 : 200 }))
}, 4000)

it.live("a mixer that closes while an impulse response loads never hands it to the device", () => {
  let arrive = (_: Response) => {}
  return withAudio(() => Effect.gen(function*() {
    const log: Audio.Trace[] = []
    const lifetime = yield* Scope.make()
    const mixer = yield* Audio.makeSilent({ buses: { hall }, trace: event => log.push(event) }).pipe(Scope.provide(lifetime))
    const loading = yield* Effect.forkChild(Effect.flip(mixer.prepareBus("hall")), { startImmediately: true })
    yield* Effect.sleep(5)
    yield* Scope.close(lifetime, Exit.void)
    arrive(new Response("ok"))
    const error = yield* Fiber.join(loading)
    assert.ok(error instanceof Audio.AudioError)
    assert.equal(error.reason, "closed")
    assert.ok(log.every(event => event._tag !== "Impulse"))
  }), {}, () => new Promise(resolve => { arrive = resolve }))
}, 4000)

it.live("sends that would feed a bus back into itself are refused and change nothing", () => withAudio(log => Effect.gen(function*() {
  const refused = (from: string, to: string) => Effect.map(Effect.exit(Audio.bus(from).send(to, 0.5)), exit => {
    assert.ok(Exit.isFailure(exit))
    assert.match(String(exit.cause), /cannot send to/)
  })
  log.length = 0
  yield* refused("hall", "hall")
  yield* refused("hall", "steps")
  yield* refused("far", "steps")
  yield* refused("master", "hall")
  assert.ok(log.every(event => event._tag !== "Send"))
  // Another way to the same reverb is no loop.
  yield* Audio.bus("steps").send("far", 0.2)
  assert.equal(log.at(-1)?._tag, "Send")
}), { buses: { steps: { sends: { hall: 1 } }, hall: { ...hall, sends: { far: 1 } }, far: {} } }), 4000)

it.live("a loop or a value out of range in the settings fails the mixer", () => Effect.gen(function*() {
  const wrong: Audio.Settings["buses"][] = [
    { a: { sends: { b: 1 } }, b: { sends: { a: 1 } } }, { master: { sends: { a: 1 } } }, { a: { sends: { b: -1 } } },
    { a: { lowpass: 0 } }, { a: { lowpass: Infinity } }, { a: { compressor: { ratio: 0.5 } } },
    { a: { compressor: { threshold: 6 } } }, { a: { compressor: { attackMs: 2000 } } }, { a: { reverb: { impulse, wet: -1 } } }
  ]
  for (const buses of wrong) {
    const exit = yield* Effect.exit(Effect.scoped(Audio.makeSilent({ ...(buses && { buses }) })))
    assert.ok(Exit.isFailure(exit), JSON.stringify(buses))
    assert.match(String(exit.cause), /RangeError/)
  }
}), 4000)
