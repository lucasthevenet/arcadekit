/** Fades of a gain, read from the output of a real device. The clip is a constant 1, so the output is the gain itself. */
import { expect, it } from "@effect/vitest"
import { Effect, Layer, type Scope } from "effect"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { WebAudio } from "arcadekit/browser"
import { recorded, unlock, wav } from "../fixtures/audio/recorded.ts"

const clip = Asset.sound("/one.wav")
const music = Audio.bus("music")

/** Plays the constant on the music bus and hands over its voice and the recorded gain. */
const withGain = (
  program: (gain: readonly number[], rate: number, voice: Audio.Voice) =>
    Effect.Effect<void, Audio.AudioError, Scope.Scope | Audio.Mixer>
) => Effect.gen(function*() {
  const { context, left } = yield* recorded
  const file = wav(new Int16Array(context.sampleRate / 10).fill(32767), context.sampleRate)
  yield* Effect.gen(function*() {
    yield* unlock
    const voice = yield* Audio.play(clip, { bus: "music", loop: true, pan: -1 })
    // Long enough for a fade that counts from the last change to be far along already.
    yield* Effect.sleep(500)
    yield* program(left, context.sampleRate, voice)
  }).pipe(Effect.provide(Layer.merge(
    Asset.layer({ fetch: async () => new Response(file.slice(0)) }), WebAudio.layer({ context })
  )))
})

/** A new fade can miss the block that is being rendered. The gain then catches up in one step, smaller than this. */
const step = 0.05

/** The biggest change from one sample to the next. */
const jump = (gain: readonly number[]) => gain.slice(1).reduce((most, x, i) => Math.max(most, Math.abs(x - gain[i]!)), 0)

for (const target of ["bus", "voice"] as const) {
  it.live(`a fade of a ${target} starts from the current gain, after a pause and in the middle of another fade`, () =>
    withGain((gain, _, voice) => Effect.gen(function*() {
      const fade = target === "bus" ? music.fade : voice.fade
      const from = gain.length
      yield* fade(0.2, 300)
      yield* Effect.sleep(150)
      yield* fade(1, 300)
      yield* Effect.sleep(500)
      yield* fade(0.5, 200)
      yield* Effect.sleep(400)
      const heard = gain.slice(from)
      expect(Math.min(...heard)).toBeLessThan(0.9)
      expect(heard.at(-1)).toBeCloseTo(0.5, 3)
      expect(jump(heard)).toBeLessThan(step)
    })))
}

it.live("many fades that interrupt each other never click", () =>
  withGain((gain, _, voice) => Effect.gen(function*() {
    const from = gain.length
    // Far enough into each fade that its first value is a jump away, and often enough to meet a click that is rare.
    for (let i = 0; i < 60; i++) {
      yield* voice.fade(i % 2 ? 1 : 0.2, 150)
      yield* Effect.sleep(90 + i % 7)
    }
    yield* Effect.sleep(200)
    expect(jump(gain.slice(from))).toBeLessThan(step)
  })), 20_000)

it.live("a gain that is set and faded in the same moment fades from what was set", () =>
  withGain((gain, rate) => Effect.gen(function*() {
    /** The gain 100 ms after it dropped to 0, half way through its fade of 200 ms. */
    const halfway = (from: number) => {
      const low = gain.findIndex((x, i) => i >= from && x < 0.1)
      expect(low).toBeGreaterThan(-1)
      expect(jump(gain.slice(low))).toBeLessThan(step)
      return gain[low + rate / 10]!
    }
    let from = gain.length
    yield* Effect.andThen(music.gain(0), music.fade(1, 200))
    yield* Effect.sleep(400)
    expect(halfway(from)).toBeCloseTo(0.5, 1)
    expect(gain.at(-1)).toBeCloseTo(1, 3)

    // A device that stands still has rendered neither of the two when it goes on.
    yield* Audio.suspend
    from = gain.length
    yield* Effect.andThen(music.gain(0), music.fade(1, 200))
    yield* Audio.unlock
    yield* Effect.sleep(400)
    expect(halfway(from)).toBeCloseTo(0.5, 1)
  })))
