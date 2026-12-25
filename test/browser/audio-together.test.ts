/** Sounds that start together, recorded from the output of a real device. */
import { afterEach, expect, it, vi } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { userEvent } from "vitest/browser"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { WebAudio } from "arcadekit/browser"

/** A mono file with 16 bits a sample. */
function wav(samples: Int16Array, sampleRate: number) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const text = (at: number, value: string) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  text(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); text(8, "WAVEfmt ")
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  text(36, "data"); view.setUint32(40, samples.length * 2, true)
  samples.forEach((sample, i) => view.setInt16(44 + i * 2, sample, true))
  return view.buffer
}

const recorder = `registerProcessor("recorder", class extends AudioWorkletProcessor {
  process([input]) {
    if (input.length) this.port.postMessage(input.map(channel => channel.slice()))
    return true
  }
})`

/** A context whose output passes through a recorder, one array for each side. */
const recorded = Effect.gen(function*() {
  const context = yield* Effect.acquireRelease(Effect.sync(() => new AudioContext()), c => Effect.promise(() => c.close()))
  const url = URL.createObjectURL(new Blob([recorder], { type: "text/javascript" }))
  yield* Effect.promise(() => context.audioWorklet.addModule(url))
  URL.revokeObjectURL(url)
  const node = new AudioWorkletNode(context, "recorder", { channelCount: 2, channelCountMode: "explicit" })
  const left: number[] = []
  const right: number[] = []
  node.port.onmessage = ({ data }: MessageEvent<[Float32Array, Float32Array]>) => {
    left.push(...data[0])
    right.push(...data[1])
  }
  node.connect(context.destination)
  Object.defineProperty(context, "destination", { value: node })
  return { context, left, right }
})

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
  // Noise, so that two loops which are one sample apart differ almost everywhere.
  let seed = 1
  const noise = Int16Array.from({ length: Math.round(context.sampleRate / 10) }, () => {
    seed = Math.imul(seed, 48271) >>> 0
    return (seed >>> 16) - 32768
  })
  const file = wav(noise, context.sampleRate)
  const assets = Asset.layer({ fetch: async () => new Response(file.slice(0)) })
  yield* Effect.gen(function*() {
    yield* Effect.promise(() => userEvent.click(document.body))
    yield* Audio.unlock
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
  const count = noise.length * 5
  expect(left.length - first).toBeGreaterThan(count)
  let apart = 0
  let unlike = 0
  for (let i = 0; i < count; i++) {
    if (Math.abs(left[first + i]! - right[first + i]!) > 1e-6) apart++
    if (Math.abs(left[first + i]! - noise[i % noise.length]! / 32768) > 1e-3) unlike++
  }
  expect(apart).toBe(0)
  // Each side plays the loop itself, so the comparison above is about sound and not about silence.
  expect(unlike).toBe(0)
}))
