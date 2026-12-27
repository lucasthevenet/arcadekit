/** Sounds that are easy to recognise on a tape. */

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

export const tone = (hertz: number, seconds: number, gain: number, rate: number) =>
  Int16Array.from({ length: Math.round(seconds * rate) }, (_, i) => Math.sin(2 * Math.PI * hertz * i / rate) * gain * 32767)
