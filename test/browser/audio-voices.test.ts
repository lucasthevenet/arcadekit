/** Speed and filter of a sounding voice, heard at the output of a real device. */
import { expect, it } from "@effect/vitest"
import { Effect, Layer, type Scope } from "effect"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { WebAudio } from "arcadekit/browser"
import { noise, recorded, unlock, wav } from "../fixtures/audio/recorded.ts"

const clip = Asset.sound("/clip.wav")
const loop = { loop: true, pan: -1 }

type Recorded = Effect.Success<typeof recorded>

/** Runs with a recorded device and one clip. Streams play from `url`, because no server has the clip. */
const withClip = (
  samples: (rate: number) => Int16Array,
  program: (output: Recorded & { readonly rate: number; readonly url: string }) =>
    Effect.Effect<void, Audio.AudioError | Asset.LoadError, Scope.Scope | Asset.Store | Audio.Mixer>
) => Effect.gen(function*() {
  const output = yield* recorded
  const rate = output.context.sampleRate
  const file = wav(samples(rate), rate)
  const url = yield* Effect.acquireRelease(
    Effect.sync(() => URL.createObjectURL(new Blob([file], { type: "audio/wav" }))),
    url => Effect.sync(() => URL.revokeObjectURL(url))
  )
  yield* Effect.andThen(unlock, program({ ...output, rate, url })).pipe(Effect.provide(Layer.merge(
    Asset.layer({ fetch: async () => new Response(file.slice(0)) }), WebAudio.layer({ context: output.context })
  )))
})

const tone = (hertz: number, ms: number) => (rate: number) =>
  Int16Array.from({ length: Math.round(rate * ms / 1000) }, (_, i) => 32767 * Math.sin(2 * Math.PI * hertz * i / rate))

const loudest = (samples: readonly number[]) => samples.reduce((most, x) => Math.max(most, Math.abs(x)), 0)
const jump = (samples: readonly number[]) =>
  samples.slice(1).reduce((most, x, i) => Math.max(most, Math.abs(x - samples[i]!)), 0)

/** Pitch of one stretch of 20 ms after another, from the times at which the wave rises through zero. */
function pitches(samples: readonly number[], rate: number) {
  const size = rate / 50
  return Array.from({ length: Math.floor(samples.length / size) }, (_, i) => {
    const part = samples.slice(i * size, (i + 1) * size)
    const rises = part.flatMap((x, at) => {
      const before = part[at - 1]
      return before !== undefined && before < 0 && x >= 0 ? [at - x / (x - before)] : []
    })
    return (rises.length - 1) * rate / (rises.at(-1)! - rises[0]!)
  })
}

it.live("a voice glides to a new speed from the one it has, also in the middle of another glide, and never clicks", () =>
  withClip(tone(1000, 100), ({ left, rate }) => Effect.gen(function*() {
    const voice = yield* Audio.play(clip, loop)
    // Long enough for a glide that counts from the start of the sound to be over already.
    yield* Effect.sleep(500)
    const from = left.length - rate / 10
    yield* voice.rate(2, 400)
    yield* Effect.sleep(200)
    yield* voice.rate(1, 400)
    yield* Effect.sleep(700)
    const heard = left.slice(from)
    const pitch = pitches(heard, rate)
    expect(pitch[0]).toBeCloseTo(1000, 0)
    expect(pitch.at(-1)).toBeCloseTo(1000, 0)
    // Half way up in time is half way up for the ear, which is the square root of 2.
    expect(Math.max(...pitch)).toBeGreaterThan(1300)
    const steps = pitch.slice(1).map((hertz, i) => Math.abs(hertz / pitch[i]! - 1))
    expect(Math.max(...steps)).toBeLessThan(0.08)
    // Even at double speed the wave itself never rises faster than this.
    expect(jump(heard)).toBeLessThan(2 * Math.PI * 2000 / rate)
  })))

it.live("a filter muffles one voice and leaves its neighbor on the same bus alone", () =>
  withClip(tone(8000, 100), ({ left, right, rate }) => Effect.gen(function*() {
    const muffled = yield* Audio.play(clip, loop)
    yield* Audio.play(clip, { loop: true, pan: 1 })
    yield* Effect.sleep(300)
    const last = (side: readonly number[]) => loudest(side.slice(-rate / 10))
    expect(last(left)).toBeGreaterThan(0.9)
    yield* muffled.lowpass(500, 200)
    yield* Effect.sleep(400)
    expect(last(left)).toBeLessThan(0.02)
    expect(last(right)).toBeGreaterThan(0.9)
    yield* muffled.lowpass(20_000, 200)
    yield* Effect.sleep(400)
    expect(last(left)).toBeGreaterThan(0.9)
  })))

it.live("an open filter joins a playing voice without a gap", () => {
  let content = new Int16Array()
  return withClip(rate => content = noise(rate / 10), ({ left }) => Effect.gen(function*() {
    const voice = yield* Audio.play(clip, loop)
    yield* Effect.sleep(300)
    const before = left.length
    yield* voice.lowpass(100_000, 200)
    yield* Effect.sleep(300)
    const first = left.findIndex(sample => sample !== 0)
    const wrong = left.slice(first).filter((sample, i) =>
      Math.abs(sample - content[i % content.length]! / 32768) > 1e-3)
    expect(before - first).toBeGreaterThan(content.length)
    // The device may render one block between the two calls that put the filter in.
    expect(wrong.length).toBeLessThanOrEqual(128)
  }))
})

it.live("a voice can start muffled, so that its first moment is not heard in full", () =>
  withClip(tone(8000, 100), ({ left }) => Effect.gen(function*() {
    const from = left.length
    yield* Audio.play(clip, { ...loop, lowpass: 200 })
    yield* Effect.sleep(300)
    const heard = loudest(left.slice(from))
    expect(heard).toBeGreaterThan(0)
    expect(heard).toBeLessThan(0.05)
  })))

it.live("a stream takes a filter and a new speed, and a speed beyond what an element plays is brought into range", () =>
  withClip(tone(8000, 8000), ({ left, rate, url }) => Effect.gen(function*() {
    const voice = yield* Audio.stream(url, { pan: -1 })
    while (loudest(left.slice(-rate / 10)) < 0.5) yield* Effect.sleep(20)
    yield* voice.lowpass(200, 0)
    yield* Effect.sleep(300)
    expect(loudest(left.slice(-rate / 10))).toBeLessThan(0.05)
    // At 16 times its speed the whole stream lasts half a second.
    yield* voice.rate(1000, 50)
    const end = yield* voice.awaitEnd.pipe(Effect.timeoutOption(3000))
    expect(end._tag).toBe("Some")
  })))
