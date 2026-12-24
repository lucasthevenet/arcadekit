/**
 * Sounds made from arithmetic.
 *
 * A clip is an asset like any other, and only its loader is unusual: instead of decoding a file it plays a function
 * into one. The asset store therefore renders each sound when it is first needed, keeps it and shares it.
 */
import { Effect } from "effect"
import { Asset } from "arcadekit/assets"
import type { Audio } from "arcadekit/audio"

export const sampleRate = 32_000

/** The level at `t` seconds, at any scale. Samples are asked for in order, so a wave may remember the last one. */
export type Wave = (t: number) => number

/** Wrap samples in a WAV file, 16 bits and one channel. */
function wav(samples: Float32Array) {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const view = new DataView(bytes.buffer)
  const text = (at: number, value: string) => bytes.set(new TextEncoder().encode(value), at)
  text(0, "RIFF")
  view.setUint32(4, 36 + samples.length * 2, true)
  text(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, "data")
  view.setUint32(40, samples.length * 2, true)
  // Every clip peaks at the same level, so nothing clips and the mix is decided where it is played.
  const peak = samples.reduce((most, level) => Math.max(most, Math.abs(level)), 1e-6)
  samples.forEach((level, i) => view.setInt16(44 + i * 2, level / peak * 0.9 * 0x7fff, true))
  return bytes
}

/** Work a wave out in short turns, so a long one never holds up a frame. */
const render = (seconds: number, wave: Wave) => Effect.gen(function*() {
  const samples = new Float32Array(Math.round(seconds * sampleRate)), turn = sampleRate / 4
  for (let from = 0; from < samples.length; from += turn) {
    const to = Math.min(from + turn, samples.length)
    for (let i = from; i < to; i++) samples[i] = wave(i / sampleRate)
    yield* Effect.sleep(0)
  }
  return samples
})

function synthesized(name: string, play: Effect.Effect<Float32Array>): Audio.Clip {
  return Asset.from(`data:,${name}`, Asset.loader("synthesized", {
    decode: (_, { url }) => Effect.map(play, (samples): Asset.Sound => ({ kind: "sound", url, bytes: wav(samples) })),
    size: ({ bytes }) => ({ cpuBytes: bytes.byteLength, gpuBytes: 0 })
  }))
}

/** A sound that is heard once. `make` is called for a fresh wave with nothing to remember. */
export const once = (name: string, seconds: number, make: () => Wave) => synthesized(name, Effect.suspend(() => render(seconds, make())))

/** A sound without a beginning. What runs past the end is blended over the start, so the seam cannot be heard. */
export const loop = (name: string, seconds: number, make: () => Wave, blend = 0.25) => synthesized(name, Effect.gen(function*() {
  const long = yield* render(seconds + blend, make()), over = Math.round(blend * sampleRate), length = long.length - over
  return long.slice(0, length).map((level, i) => {
    if (i >= over) return level
    const share = i / over * Math.PI / 2
    return level * Math.sin(share) + long[length + i]! * Math.cos(share)
  })
}))

export const sine = (hz: number, t: number) => Math.sin(2 * Math.PI * hz * t)
export const saw = (hz: number, t: number) => (hz * t % 1) * 2 - 1
/** On for a share of each turn and off for the rest, around a middle of 0. */
export const square = (hz: number, t: number, duty = 0.5) => (hz * t % 1 < duty ? 2 : 0) - 2 * duty
/** The frequency of a key, counted in semitones from the A of 440 Hz. */
export const key = (semitones: number) => 440 * 2 ** (semitones / 12)

/** A hit: up within `attack` seconds, then falling to a third every `fall` seconds. */
export const strike = (t: number, fall: number, attack = 0.004) => t < 0 ? 0 : Math.min(1, t / attack) * Math.exp(-t / fall)

/** A tone whose pitch glides from one frequency to another. `t` runs over `seconds`. */
export function glide(from: number, to: number, seconds: number): Wave {
  const steepness = Math.log(to / from) / seconds
  return t => Math.sin(2 * Math.PI * from * (Math.exp(steepness * t) - 1) / steepness)
}

/** Hiss, from -1 to 1. */
export function noise(seed = 1): () => number {
  let state = seed * 0x9e3779b9 >>> 0
  return () => {
    state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 >>> 0
    return ((state ^ state >>> 13) >>> 0) / 2 ** 31 - 1
  }
}

/** Take the edge off everything above `hz`. */
export function lowpass(): (level: number, hz: number) => number {
  let a = 0, b = 0
  return (level, hz) => {
    const share = 1 - Math.exp(-2 * Math.PI * hz / sampleRate)
    a += (level - a) * share
    b += (a - b) * share
    return b
  }
}
