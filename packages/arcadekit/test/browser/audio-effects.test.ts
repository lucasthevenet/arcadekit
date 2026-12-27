/** Effects of a bus, heard at the output of a real device. */
import { expect, it } from "@effect/vitest"
import { Effect, Layer, type Scope } from "effect"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { WebAudio } from "arcadekit/browser"
import { noise, recorded, unlock, wav } from "../fixtures/audio/recorded.ts"

const clip = Asset.sound("/clip.wav")
const impulse = Asset.sound("/impulse.wav")

type Recorded = Effect.Success<typeof recorded>

/** Runs with a recorded device that serves these samples. */
const withDevice = (
  buses: Audio.Settings["buses"], files: (rate: number) => Record<string, Int16Array>,
  program: (output: Recorded) => Effect.Effect<void, Audio.AudioError | Asset.LoadError, Scope.Scope | Asset.Store | Audio.Mixer>
) => Effect.gen(function*() {
  const output = yield* recorded
  const rate = output.context.sampleRate
  const served = files(rate)
  const assets = Asset.layer({ fetch: async url => new Response(wav(served[String(url)]!, rate)) })
  const device = WebAudio.layer({ context: output.context, ...(buses && { buses }) })
  yield* Effect.andThen(unlock, program(output)).pipe(Effect.provide(Layer.merge(assets, device)))
})

const tone = (rate: number, hertz: number, ms: number, level = 1) =>
  Int16Array.from({ length: Math.round(rate * ms / 1000) }, (_, i) => level * 32767 * Math.sin(2 * Math.PI * hertz * i / rate))

/** Loudness of one stretch after another, each 10 ms long. */
function levels(samples: readonly number[], rate: number) {
  const size = Math.round(rate / 100)
  return Array.from({ length: Math.floor(samples.length / size) }, (_, i) =>
    Math.sqrt(samples.slice(i * size, (i + 1) * size).reduce((sum, x) => sum + x * x, 0) / size))
}
/** What a convolver leaves behind by rounding is far below this, and so is anything a player could hear. */
const silent = 1e-6
const loudest = (samples: readonly number[], from = 0, to = samples.length) =>
  samples.slice(from, to).reduce((most, x) => Math.max(most, Math.abs(x)), 0)

it.live("a bus without effects passes every sample unchanged, and an open filter joins it without a gap", () => {
  let content = new Int16Array()
  return withDevice({}, rate => ({ "/clip.wav": content = noise(rate / 10) }), ({ left }) => Effect.gen(function*() {
    yield* Audio.play(clip, { bus: "music", loop: true, pan: -1 })
    yield* Effect.sleep(300)
    const before = left.length
    yield* Audio.bus("music").lowpass(100_000, 200)
    yield* Effect.sleep(300)

    const first = left.findIndex(sample => sample !== 0)
    const wrong = left.slice(first).flatMap((sample, i) =>
      Math.abs(sample - content[i % content.length]! / 32768) > 1e-3 ? [first + i] : [])
    expect(before - first).toBeGreaterThan(content.length)
    expect(wrong.filter(i => i < before)).toEqual([])
    // The device may render one block between the two calls that put the filter in.
    expect(wrong.length).toBeLessThanOrEqual(128)
  }))
})

it.live("a filter fades from where it is, however long ago it last moved, and opens again", () => withDevice(
  { music: { lowpass: 20_000 } }, rate => ({ "/clip.wav": tone(rate, 8000, 100) }),
  ({ context, left }) => Effect.gen(function*() {
    const { sampleRate } = context
    yield* Audio.play(clip, { bus: "music", loop: true, pan: -1 })
    yield* Effect.sleep(500)
    const muffled = left.length
    yield* Audio.bus("music").lowpass(500, 400)
    yield* Effect.sleep(600)
    const opened = left.length
    yield* Audio.bus("music").lowpass(20_000, 200)
    yield* Effect.sleep(400)

    const open = loudest(left, muffled - sampleRate / 10, muffled)
    expect(open).toBeGreaterThan(0.9)
    expect(loudest(left, opened - sampleRate / 10, opened)).toBeLessThan(0.02)
    expect(loudest(left, left.length - sampleRate / 10)).toBeGreaterThan(0.9)
    // Gradual: no stretch of 10 ms is much quieter than the one before it.
    const fade = levels(left.slice(muffled - sampleRate / 20, opened), sampleRate)
    const steps = fade.slice(1).map((level, i) => fade[i]! - level)
    expect(Math.max(...steps)).toBeLessThan(0.15)

    // Half way down, a second fade to the same place carries on. It doesn't open the filter again.
    yield* Audio.bus("music").lowpass(500, 400)
    yield* Effect.sleep(200)
    const again = left.length
    yield* Audio.bus("music").lowpass(500, 400)
    yield* Effect.sleep(600)
    // From 50 ms before it. Until then the tone gets a little louder, because a low-pass boosts what is at its cutoff.
    const down = levels(left.slice(again - sampleRate / 20), sampleRate)
    expect(Math.max(...down.slice(1).map((level, i) => level - down[i]!))).toBeLessThan(0.02)
    expect(down.at(-1)).toBeLessThan(0.02)
  })
))

it.live("two buses share one reverb, which is silent until it has its impulse response", () => {
  // An echo of one reflection, 100 ms after the sound.
  const reflection = (rate: number) => {
    const samples = new Int16Array(rate / 10 + 1)
    samples[rate / 10] = 32767
    return samples
  }
  return withDevice(
    { steps: { sends: { hall: 1 } }, voices: { sends: { hall: 1 } }, hall: { reverb: { impulse } } },
    rate => ({ "/clip.wav": tone(rate, 1000, 20), "/impulse.wav": reflection(rate) }),
    ({ context, left, right }) => Effect.gen(function*() {
      /** Peak of the sound and of its echo on the side it is played on, and of anything on the other side. */
      const hear = (bus: string, pan: -1 | 1) => Effect.gen(function*() {
        const [side, other] = pan < 0 ? [left, right] : [right, left]
        const from = side.length
        const voice = yield* Audio.play(clip, { bus, pan })
        yield* voice.awaitEnd
        yield* Effect.sleep(250)
        const first = side.findIndex((sample, i) => i >= from && Math.abs(sample) > silent)
        const across = loudest(other, from)
        if (first < 0) return { sound: 0, echo: 0, across }
        const at = (ms: number) => first + Math.round(context.sampleRate * ms / 1000)
        return { sound: loudest(side, first, at(25)), echo: loudest(side, at(90), at(130)), across }
      })
      const early = yield* hear("steps", -1)
      expect(early.sound).toBeGreaterThan(0.9)
      expect(early.echo).toBeLessThan(silent)

      yield* Audio.bus("hall").prepare
      for (const [bus, pan] of [["steps", -1], ["voices", 1]] as const) {
        const { sound, echo, across } = yield* hear(bus, pan)
        expect(sound).toBeCloseTo(early.sound, 3)
        expect(echo).toBeGreaterThan(0.01)
        expect(across).toBeLessThan(silent)
      }
      // A filter that joins a bus later sits before its sends, so it muffles the echo as well.
      yield* Audio.bus("steps").lowpass(20_000)
      expect((yield* hear("steps", -1)).echo).toBeGreaterThan(0.01)
      yield* Audio.bus("steps").lowpass(20)
      const muffled = yield* hear("steps", -1)
      expect(muffled.sound).toBeLessThan(0.1)
      expect(muffled.echo).toBeLessThan(0.005)
      yield* Audio.bus("steps").lowpass(20_000)
      // A bus that is silent sends nothing, and a send that is closed leaves the sound alone.
      yield* Audio.bus("steps").mute(true)
      const muted = yield* hear("steps", -1)
      expect(muted.sound + muted.echo + muted.across).toBeLessThan(silent)
      yield* Audio.bus("voices").send("hall", 0)
      const dry = yield* hear("voices", 1)
      expect(dry.sound).toBeCloseTo(early.sound, 3)
      expect(dry.echo).toBeLessThan(silent)
    })
  )
})

it.live("a compressor brings a loud and a quiet sound closer together", () => withDevice(
  { music: { compressor: { threshold: -40, knee: 0, ratio: 20 } } }, rate => ({ "/clip.wav": tone(rate, 1000, 100) }),
  ({ context, left }) => Effect.gen(function*() {
    const level = (gain: number) => Effect.scoped(Effect.gen(function*() {
      yield* Audio.play(clip, { bus: "music", loop: true, pan: -1, gain })
      yield* Effect.sleep(500)
      return loudest(left, left.length - context.sampleRate / 10)
    }))
    const loud = yield* level(1)
    yield* Effect.sleep(300)
    const quiet = yield* level(0.05)
    expect(quiet).toBeGreaterThan(0)
    expect(loud / quiet).toBeLessThan(4)
  })
))

it.live("a send fades from where it is, also right after it was set or in the middle of another fade", () => withDevice(
  { music: { gain: 1 }, side: {} }, rate => ({ "/clip.wav": new Int16Array(rate / 10).fill(32767) }),
  ({ context, left }) => Effect.gen(function*() {
    const music = Audio.bus("music")
    /** The clip is a constant 1 and reaches the output twice, so this is what the send lets through. */
    const sent = (from: number) => left.slice(from).map(sample => sample - 1)
    /** A fade that misses the block being rendered catches up in one step, smaller than this. */
    const step = 0.05
    const jump = (gain: readonly number[]) =>
      gain.slice(1).reduce((most, x, i) => Math.max(most, Math.abs(x - gain[i]!)), 0)
    yield* music.send("side", 1)
    yield* Audio.play(clip, { bus: "music", loop: true, pan: -1 })
    yield* Effect.sleep(500)

    let from = left.length
    yield* Effect.andThen(music.send("side", 0), music.send("side", 1, 200))
    yield* Effect.sleep(400)
    const set = sent(from)
    const low = set.findIndex(gain => gain < 0.1)
    expect(low).toBeGreaterThan(-1)
    expect(set[low + context.sampleRate / 10]).toBeCloseTo(0.5, 1)
    expect(set.at(-1)).toBeCloseTo(1, 3)

    // Far enough into each fade that its first value is a jump away, and often enough to meet a click that is rare.
    from = left.length
    for (let i = 0; i < 60; i++) {
      yield* music.send("side", i % 2 ? 1 : 0.2, 150)
      yield* Effect.sleep(90 + i % 7)
    }
    yield* Effect.sleep(200)
    expect(jump(sent(from))).toBeLessThan(step)
  })
), 20_000)
