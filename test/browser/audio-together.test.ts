/** Sounds that start together, recorded from the output of a real device. */
import { afterEach, expect, it, vi } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { WebAudio } from "arcadekit/browser"
import { noise, recorded, unlock, wav } from "../fixtures/audio/recorded.ts"

afterEach(() => { vi.restoreAllMocks() })

it.live("two loops that start together stay on the same sample", () => Effect.gen(function*() {
  const { context, left, right } = yield* recorded
  // A busy page: the device renders several blocks between one start and the next.
  const start = AudioBufferSourceNode.prototype.start
  vi.spyOn(AudioBufferSourceNode.prototype, "start").mockImplementation(function(this: AudioBufferSourceNode, ...args) {
    start.apply(this, args)
    const until = performance.now() + 20
    while (performance.now() < until) { /* Hold the thread. */ }
  })
  const content = noise(Math.round(context.sampleRate / 10))
  const file = wav(content, context.sampleRate)
  const assets = Asset.layer({ fetch: async () => new Response(file.slice(0)) })
  yield* Effect.gen(function*() {
    yield* unlock
    // Two files with the same content, one on each side.
    yield* Audio.playTogether([
      { clip: Asset.sound("/calm.wav"), loop: true, pan: -1 },
      { clip: Asset.sound("/fight.wav"), loop: true, pan: 1 }
    ])
    yield* Effect.sleep(600)
    // They also stay together when the page is hidden for a while.
    yield* Audio.suspend
    yield* Effect.sleep(50)
    yield* Audio.unlock
    yield* Effect.sleep(600)
  }).pipe(Effect.provide(Layer.merge(assets, WebAudio.layer({ context }))))

  const first = left.findIndex(sample => sample !== 0)
  expect(first).toBeGreaterThan(-1)
  expect(right.findIndex(sample => sample !== 0)).toBe(first)
  const count = content.length * 5
  expect(left.length - first).toBeGreaterThan(count)
  let apart = 0
  let unlike = 0
  for (let i = 0; i < count; i++) {
    if (Math.abs(left[first + i]! - right[first + i]!) > 1e-6) apart++
    if (Math.abs(left[first + i]! - content[i % content.length]! / 32768) > 1e-3) unlike++
  }
  expect(apart).toBe(0)
  // Each side plays the loop itself, so the comparison above is about sound and not about silence.
  expect(unlike).toBe(0)
}))
