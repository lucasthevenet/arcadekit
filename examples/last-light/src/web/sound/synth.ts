import { clamp } from "../../road/road.ts"

/** Samples per second of everything made here. A device that runs at another rate converts while playing. */
export const sampleRate = 48000

export type Wave = Float32Array<ArrayBuffer>
export type Random = () => number

export const silence = (seconds: number): Wave => new Float32Array(Math.round(seconds * sampleRate))

/** One sample after another from the time in seconds. */
export function draw(seconds: number, sample: (t: number, i: number) => number): Wave {
  const wave = silence(seconds)
  for (let i = 0; i < wave.length; i++) wave[i] = sample(i / sampleRate, i)
  return wave
}

export function hiss(seconds: number, random: Random): Wave {
  const wave = silence(seconds)
  for (let i = 0; i < wave.length; i++) wave[i] = random() * 2 - 1
  return wave
}

/** Single hits of very different strength, `rate` of them in a second. Filtered, they sound like grit and not like rain. */
export function grit(seconds: number, rate: number, random: Random) {
  const wave = silence(seconds)
  for (let n = Math.round(seconds * rate); n > 0; n--) {
    wave[Math.floor(random() * wave.length)]! += (random() * 2 - 1) ** 3
  }
  return wave
}

/** A tone that dies away. Hertz, loudness at the start, seconds until a third of it is left, and where the wave starts. */
export type Mode = readonly [hertz: number, level: number, fade: number, phase?: number]

/** Struck things: tones that start together and fade each at its own pace. */
export function struck(seconds: number, modes: readonly Mode[]): Wave {
  const out = silence(seconds)
  for (const [hertz, level, fade, phase = 0] of modes) {
    // A pointer that turns and shrinks with every sample costs far less than a sine and a power for each.
    const step = (2 * Math.PI * hertz) / sampleRate
    const shrink = Math.exp(-1 / (fade * sampleRate))
    const [cos, sin] = [Math.cos(step) * shrink, Math.sin(step) * shrink]
    let [x, y] = [Math.cos(phase) * level, Math.sin(phase) * level]
    const heard = Math.min(out.length, 9 * fade * sampleRate)
    for (let i = 0; i < heard; i++) {
      out[i]! += y
      const turned = x * cos - y * sin
      y = x * sin + y * cos
      x = turned
    }
  }
  return out
}

/** A slow curve through random heights between 0 and 1 that ends where it starts. */
export function wander(seconds: number, perSecond: number, random: Random) {
  const out = silence(seconds)
  const count = Math.max(3, Math.round(seconds * perSecond))
  const first = random()
  let [height, end] = [first, 0]
  for (let n = 0, i = 0; n < count; n++) {
    const [start, next] = [end, n === count - 1 ? first : random()]
    end = Math.round(((n + 1) * out.length) / count)
    for (; i < end; i++) {
      const t = (i - start) / (end - start)
      out[i] = height + (next - height) * t * t * (3 - 2 * t)
    }
    height = next
  }
  return out
}

export type Shape = "lowpass" | "highpass" | "bandpass"

/**
 * A second-order filter. With `loop` it first hears the end of the sound, so its memory at the start is what the end
 * leaves behind and the loop has no seam.
 */
export function filter(wave: Wave, shape: Shape, hertz: number, q = Math.SQRT1_2, loop = false): Wave {
  const angle = (2 * Math.PI * clamp(hertz, 1, sampleRate * 0.49)) / sampleRate
  const [cos, alpha] = [Math.cos(angle), Math.sin(angle) / (2 * q)]
  const scale = 1 / (1 + alpha)
  const b0 = (shape === "bandpass" ? alpha : shape === "lowpass" ? (1 - cos) / 2 : (1 + cos) / 2) * scale
  const b1 = (shape === "bandpass" ? 0 : shape === "lowpass" ? 1 - cos : -1 - cos) * scale
  const b2 = shape === "bandpass" ? -b0 : b0
  const [a1, a2] = [-2 * cos * scale, (1 - alpha) * scale]
  const length = wave.length
  const out = new Float32Array(length)
  let z1 = 0,
    z2 = 0
  for (let i = loop ? -Math.min(length, sampleRate / 2) : 0; i < length; i++) {
    const x = wave[i < 0 ? i + length : i]!
    const y = b0 * x + z1
    z1 = b1 * x - a1 * y + z2
    z2 = b2 * x - a2 * y
    if (i >= 0) out[i] = y
  }
  return out
}

/** The same filter for a sound that will repeat. */
export const around = (wave: Wave, shape: Shape, hertz: number, q?: number) => filter(wave, shape, hertz, q, true)

/** Sum of sounds of one length, each with its own weight. */
export function blend(...parts: readonly (readonly [weight: number, wave: Wave])[]): Wave {
  const out = new Float32Array(parts[0]![1].length)
  for (const [weight, wave] of parts) for (let i = 0; i < out.length; i++) out[i]! += weight * wave[i]!
  return out
}

export function shaped(wave: Wave, level: (t: number, i: number) => number): Wave {
  const out = new Float32Array(wave.length)
  for (let i = 0; i < out.length; i++) out[i] = wave[i]! * level(i / sampleRate, i)
  return out
}

/** Add one sound to another. What runs past the end comes back in at the start, or is lost without `loop`. */
export function lay(onto: Wave, wave: Wave, seconds: number, gain = 1, loop = false) {
  const start = Math.round(seconds * sampleRate)
  for (let i = 0; i < wave.length; i++) {
    const at = start + i
    if (at < onto.length) onto[at]! += wave[i]! * gain
    else if (loop) onto[at % onto.length]! += wave[i]! * gain
    else return
  }
}

export function loudness(wave: Wave) {
  let sum = 0
  for (const x of wave) sum += x * x
  return Math.sqrt(sum / wave.length)
}
export function peak(wave: Wave) {
  let most = 0
  for (const x of wave) most = Math.max(most, Math.abs(x))
  return most
}

/** Bring a sound to an even loudness. The few samples far above it are bent over so that they cannot click. */
export function leveled(wave: Wave, target = 0.2): Wave {
  const gain = target / loudness(wave)
  const out = new Float32Array(wave.length)
  for (let i = 0; i < out.length; i++) {
    const x = wave[i]! * gain
    out[i] = x / Math.sqrt(1 + x * x)
  }
  return out
}

/** Let the echo of an open place follow a sound, a little different for each ear. */
export function outdoors(wave: Wave, seconds: number, wet: number): readonly [Wave, Wave] {
  const ear = (spread: number) => {
    const out = blend([1, wave])
    for (const delay of [0.0297, 0.0371, 0.0411, 0.0437]) {
      const size = Math.round((delay + spread) * sampleRate)
      const memory = new Float32Array(size)
      const back = 10 ** ((-3 * size) / sampleRate / seconds)
      let dull = 0
      for (let i = 0, at = 0; i < wave.length; i++) {
        const heard = memory[at]!
        dull += (heard - dull) * 0.45
        memory[at] = wave[i]! + dull * back
        out[i]! += heard * wet * 0.5
        at = at + 1 === size ? 0 : at + 1
      }
    }
    return out
  }
  return [ear(0), ear(0.0023)]
}

/** A 16-bit wave file. */
export function wav(channels: readonly Wave[]) {
  const [count, length] = [channels.length, channels[0]!.length]
  const size = length * count * 2
  const view = new DataView(new ArrayBuffer(44 + size))
  const word = (at: number, text: string) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  word(0, "RIFF")
  view.setUint32(4, 36 + size, true)
  word(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, count, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * count * 2, true)
  view.setUint16(32, count * 2, true)
  view.setUint16(34, 16, true)
  word(36, "data")
  view.setUint32(40, size, true)
  channels.forEach((channel, c) =>
    channel.forEach((x, i) => view.setInt16(44 + (i * count + c) * 2, clamp(x, -1, 1) * 32767, true))
  )
  return view.buffer
}
