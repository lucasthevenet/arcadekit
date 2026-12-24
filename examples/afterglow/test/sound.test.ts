import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Asset } from "arcadekit/assets"
import type { Audio } from "arcadekit/audio"
import * as Score from "../src/sound/score.ts"

const { gears, ...rest } = Score
const clips: readonly (readonly [string, Audio.Clip])[] = [
  ...gears.map((clip, i) => [`gear ${i}`, clip] as const), ...Object.entries(rest)
]

const levels = (clip: Audio.Clip) => Effect.map(Asset.acquire(clip), ({ bytes }) => {
  const pcm = new DataView(bytes.buffer, bytes.byteOffset + 44)
  return Float64Array.from({ length: pcm.byteLength / 2 }, (_, i) => pcm.getInt16(i * 2, true) / 0x7fff)
})
const mean = (values: Float64Array) => values.reduce((sum, value) => sum + value, 0) / values.length

it.live.each(clips)("%s can be heard and does not clip", ([, clip]) => Effect.gen(function*() {
  const samples = yield* levels(clip)
  const middle = mean(samples)
  const loudness = Math.sqrt(mean(samples.map(level => (level - middle) ** 2)))
  expect(loudness).toBeGreaterThan(0.05)
  expect(Math.abs(middle)).toBeLessThan(0.02)
  expect(samples.every(level => Math.abs(level) < 0.95)).toBe(true)
}).pipe(Effect.scoped, Effect.provide(Asset.layer())))
