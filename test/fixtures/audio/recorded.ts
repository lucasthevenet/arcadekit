/** Records what a real device plays, one array for each side, so a browser test can compare samples. */
import { Effect } from "effect"
import { userEvent } from "vitest/browser"
import { Audio } from "arcadekit/audio"

/** A mono file with 16 bits a sample. */
export function wav(samples: Int16Array, sampleRate: number) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const text = (at: number, value: string) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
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
  samples.forEach((sample, i) => view.setInt16(44 + i * 2, sample, true))
  return view.buffer
}

/** Noise that is the same on every run. Two copies that are one sample apart differ almost everywhere. */
export function noise(length: number) {
  let seed = 1
  return Int16Array.from({ length }, () => {
    seed = Math.imul(seed, 48271) >>> 0
    return (seed >>> 16) - 32768
  })
}

const recorder = `registerProcessor("recorder", class extends AudioWorkletProcessor {
  process([input]) {
    if (input.length) this.port.postMessage(input.map(channel => channel.slice()))
    return true
  }
})`

/** A context whose output passes through a recorder on its way to the speakers. */
export const recorded = Effect.gen(function*() {
  const context = yield* Effect.acquireRelease(
    Effect.sync(() => new AudioContext()), context => Effect.promise(() => context.close())
  )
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

/** A browser starts a device only after the player has acted. */
export const unlock = Effect.andThen(Effect.promise(() => userEvent.click(document.body)), Audio.unlock)
