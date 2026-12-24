import { Effect } from "effect"
import { Asset } from "arcadekit/assets"

const rate = 48000
/** Samples of silence every mp3 decoder adds on top of what the encoder added. */
const delay = 529
const frame = 1152

/** What the header of an mp3 says about its length: all samples, and the silence in front and behind. */
export function measure(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let i = 0; i + 160 < Math.min(bytes.length, 400); i++) {
    const word = view.getUint32(i)
    // "Xing" or "Info"
    if (word !== 0x58696e67 && word !== 0x496e666f) continue
    const has = view.getUint32(i + 4)
    if (!(has & 1)) return undefined
    const tag = i + 12 + (has & 2 ? 4 : 0) + (has & 4 ? 100 : 0) + (has & 8 ? 4 : 0)
    const padding = view.getUint32(tag + 20) & 0xffffff
    const samples = view.getUint32(i + 8) * frame
    const [front, back] = [padding >> 12, padding & 0xfff]
    return { samples, front, length: samples - front - back }
  }
  return undefined
}

/** Sixteen-bit samples of a part of a decoded sound, as the bytes of a wave file. */
export function wave(channels: readonly Float32Array[], from: number, length: number) {
  const size = length * channels.length * 2
  const bytes = new Uint8Array(44 + size)
  const view = new DataView(bytes.buffer)
  const words: readonly [number, string][] = [
    [0, "RIFF"],
    [8, "WAVE"],
    [12, "fmt "],
    [36, "data"]
  ]
  for (const [at, word] of words) for (let i = 0; i < 4; i++) view.setUint8(at + i, word.charCodeAt(i))
  view.setUint32(4, 36 + size, true)
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels.length, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * channels.length * 2, true)
  view.setUint16(32, channels.length * 2, true)
  view.setUint16(34, 16, true)
  view.setUint32(40, size, true)
  let at = 44
  for (let i = 0; i < length; i++) {
    for (const channel of channels) {
      view.setInt16(at, Math.max(-1, Math.min(1, channel[from + i] ?? 0)) * 32767, true)
      at += 2
    }
  }
  return bytes
}

/** Whether this browser heeds the header. The first loop tells, and the others need not be decoded twice. */
let heeds = false
/**
 * An mp3 always carries some silence at both ends. Its header says how much, and a browser that ignores it plays a gap
 * on every turn of a loop. So decode it once: if it came out too long, hand the mixer a wave file of the right part.
 */
async function trimmed(bytes: Uint8Array) {
  const told = measure(bytes)
  if (heeds || !told || typeof OfflineAudioContext === "undefined") return bytes
  const sound = await new OfflineAudioContext(2, 1, rate).decodeAudioData(Uint8Array.from(bytes).buffer)
  if (sound.length <= told.length + 8) {
    heeds = true
    return bytes
  }
  const channels = Array.from({ length: sound.numberOfChannels }, (_, i) => sound.getChannelData(i))
  return wave(channels, told.front + delay, told.length)
}

const seamless = Asset.loader<Asset.Sound>("seamless", {
  decode: (bytes, { url }) =>
    Effect.map(
      Effect.tryPromise(() => trimmed(bytes)),
      kept => ({ kind: "sound" as const, url, bytes: kept })
    )
})
/** A sound whose end meets its start. */
export const loop = (url: string) => Asset.from(url, seamless)
