// The small signal library the generators share. Every sound is computed at 48 kHz from a seed, so any build repeats.
export const rate = 48000
export const samples = seconds => Math.max(1, Math.round(seconds * rate))
export const silence = seconds => new Float32Array(samples(seconds))
export const clamp = (x, low, high) => Math.min(high, Math.max(low, x))
export const mix = (a, b, t) => a + (b - a) * t
export const decibels = db => 10 ** (db / 20)
/** Smoothly 0 to 1 while x goes from a to b. */
export const ease = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

/** A seeded random source with the few distributions the models need. */
export function dice(seed) {
  let state = typeof seed === "number" ? seed >>> 0 : 2166136261
  if (typeof seed === "string") for (const c of seed) state = Math.imul(state ^ c.charCodeAt(0), 16777619) >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const gauss = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next())
  return {
    next,
    gauss,
    range: (low, high) => low + (high - low) * next(),
    /** Evenly spread over octaves instead of hertz. */
    octaves: (low, high) => low * (high / low) ** next(),
    /** Time until the next event of a Poisson process. */
    wait: perSecond => -Math.log(1 - next()) / perSecond,
    pick: list => list[Math.floor(next() * list.length)]
  }
}

export function noise(seconds, random) {
  const out = silence(seconds)
  for (let i = 0; i < out.length; i++) out[i] = random.next() * 2 - 1
  return out
}

// Filters. Coefficients follow the usual second-order designs, and each call filters in place and returns its buffer.
function section(kind, hz, q, db) {
  const w = (2 * Math.PI * clamp(hz, 5, rate * 0.49)) / rate
  const cos = Math.cos(w)
  const alpha = Math.sin(w) / (2 * q)
  const a = 10 ** (db / 40)
  const root = 2 * Math.sqrt(a) * alpha
  switch (kind) {
    case "low":
      return [(1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha]
    case "high":
      return [(1 + cos) / 2, -1 - cos, (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha]
    case "band":
      return [alpha, 0, -alpha, 1 + alpha, -2 * cos, 1 - alpha]
    case "peak":
      return [1 + alpha * a, -2 * cos, 1 - alpha * a, 1 + alpha / a, -2 * cos, 1 - alpha / a]
    case "bass":
      return [
        a * (a + 1 - (a - 1) * cos + root),
        2 * a * (a - 1 - (a + 1) * cos),
        a * (a + 1 - (a - 1) * cos - root),
        a + 1 + (a - 1) * cos + root,
        -2 * (a - 1 + (a + 1) * cos),
        a + 1 + (a - 1) * cos - root
      ]
    case "treble":
      return [
        a * (a + 1 + (a - 1) * cos + root),
        -2 * a * (a - 1 + (a + 1) * cos),
        a * (a + 1 + (a - 1) * cos - root),
        a + 1 - (a - 1) * cos + root,
        2 * (a - 1 - (a + 1) * cos),
        a + 1 - (a - 1) * cos - root
      ]
    default:
      throw new Error(`Unknown filter ${kind}`)
  }
}
export function filter(x, kind, hz, q = Math.SQRT1_2, db = 0) {
  const [b0, b1, b2, a0, a1, a2] = section(kind, hz, q, db)
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0
  for (let i = 0; i < x.length; i++) {
    const y = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0
    x2 = x1
    x1 = x[i]
    y2 = y1
    y1 = y
    x[i] = y
  }
  return x
}
/** A state-variable filter whose frequency may follow a function of time, for wind and swooshes. */
export function sweep(x, kind, hz, q) {
  let low = 0,
    band = 0
  let g = 0
  const k = 1 / q
  const out = new Float32Array(x.length)
  for (let i = 0; i < x.length; i++) {
    if (i % 16 === 0) g = Math.tan((Math.PI * clamp(hz(i / rate), 10, rate * 0.45)) / rate)
    const v = (x[i] - low - (g + k) * band) / (1 + g * (g + k))
    const bp = band + g * v
    band = bp + g * v
    const lp = low + g * bp
    low = lp + g * bp
    out[i] = kind === "band" ? bp * k : kind === "low" ? lp : v
  }
  return out
}

/** Multiply by a function of seconds. */
export function shape(x, gain) {
  for (let i = 0; i < x.length; i++) x[i] *= gain(i / rate)
  return x
}
export function scale(x, gain) {
  for (let i = 0; i < x.length; i++) x[i] *= gain
  return x
}
export function add(into, x, at = 0, gain = 1) {
  const from = Math.round(at * rate)
  for (let i = Math.max(0, -from); i < x.length && from + i < into.length; i++) into[from + i] += x[i] * gain
  return into
}
/** Rounds off peaks and adds the odd harmonics that make a low sound audible on a small speaker. Keeps the peak. */
export function saturate(x, drive) {
  const top = x.reduce((most, v) => Math.max(most, Math.abs(v)), 1e-9)
  const norm = top / Math.tanh(drive)
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh((x[i] / top) * drive) * norm
  return x
}
/** Random values that wander slowly between -1 and 1, for anything a hand or the wind does. */
export function drift(random, perSecond) {
  const points = Array.from({ length: 64 }, () => random.range(-1, 1))
  return t => {
    const p = t * perSecond
    const i = Math.floor(p)
    const f = p - i
    const [a, b] = [points[i & 63], points[(i + 1) & 63]]
    return a + (b - a) * f * f * (3 - 2 * f)
  }
}

/** A stereo buffer. A looping one wraps whatever is written past its end back to its start. */
export class Stereo {
  constructor(length, loops = false) {
    this.left = new Float32Array(length)
    this.right = new Float32Array(length)
    this.loops = loops
  }
  get length() {
    return this.left.length
  }
  /** Place a mono sound. Pan is -1 to 1, with the tiny delay to the far ear that gives a place its width. */
  add(x, at = 0, gain = 1, pan = 0) {
    const angle = ((pan + 1) * Math.PI) / 4
    const far = Math.round(Math.abs(pan) * 0.0004 * rate)
    this.write(this.left, x, at, gain * Math.cos(angle), pan > 0 ? far : 0)
    this.write(this.right, x, at, gain * Math.sin(angle), pan < 0 ? far : 0)
    return this
  }
  layer(other, at = 0, gain = 1) {
    this.write(this.left, other.left, at, gain, 0)
    this.write(this.right, other.right, at, gain, 0)
    return this
  }
  write(into, x, at, gain, late) {
    const from = Math.round(at * rate) + late
    const size = into.length
    if (this.loops) for (let i = 0; i < x.length; i++) into[(((from + i) % size) + size) % size] += x[i] * gain
    else for (let i = Math.max(0, -from); i < x.length && from + i < size; i++) into[from + i] += x[i] * gain
  }
  each(change) {
    change(this.left)
    change(this.right)
    return this
  }
  peak() {
    let top = 0
    for (let i = 0; i < this.length; i++) top = Math.max(top, Math.abs(this.left[i]), Math.abs(this.right[i]))
    return top
  }
}

const twiddles = new Map()
function transform(re, im, inverse) {
  const n = re.length
  let table = twiddles.get(n)
  if (!table) {
    table = { cos: new Float64Array(n / 2), sin: new Float64Array(n / 2) }
    for (let i = 0; i < n / 2; i++) {
      table.cos[i] = Math.cos((2 * Math.PI * i) / n)
      table.sin[i] = Math.sin((2 * Math.PI * i) / n)
    }
    twiddles.set(n, table)
  }
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  const sign = inverse ? 1 : -1
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2
    const stride = n / size
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = table.cos[k * stride]
        const wi = sign * table.sin[k * stride]
        const a = start + k
        const b = a + half
        const tr = re[b] * wr - im[b] * wi
        const ti = re[b] * wi + im[b] * wr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) ((re[i] /= n), (im[i] /= n))
}
export const spectrum = (re, im) => transform(re, im, false)

/** Convolve a mono sound with a stereo response. One complex transform carries both sides. */
export function convolve(x, response) {
  let size = 2
  while (size < response.length * 2) size *= 2
  const block = size - response.length + 1
  const kr = new Float64Array(size)
  const ki = new Float64Array(size)
  kr.set(response.left)
  ki.set(response.right)
  transform(kr, ki, false)
  const out = new Stereo(x.length + response.length)
  for (let start = 0; start < x.length; start += block) {
    const re = new Float64Array(size)
    const im = new Float64Array(size)
    re.set(x.subarray(start, start + block))
    transform(re, im, false)
    for (let i = 0; i < size; i++) {
      const r = re[i] * kr[i] - im[i] * ki[i]
      im[i] = re[i] * ki[i] + im[i] * kr[i]
      re[i] = r
    }
    transform(re, im, true)
    const end = Math.min(size, out.length - start)
    for (let i = 0; i < end; i++) {
      out.left[start + i] += re[i]
      out.right[start + i] += im[i]
    }
  }
  return out
}

/** Keeps peaks under a ceiling. The gain starts to fall 4 ms before the peak that needs it. */
export function limit(sound, ceiling, release = 0.12) {
  const { left, right, length, loops } = sound
  const ahead = samples(0.004)
  const need = new Float32Array(length)
  for (let i = 0; i < length; i++)
    need[i] = Math.min(1, ceiling / Math.max(1e-9, Math.abs(left[i]), Math.abs(right[i])))
  const held = new Float32Array(length)
  const queue = new Int32Array(length + ahead + 1)
  let head = 0,
    tail = 0
  const at = i => (i < length ? need[i] : loops ? need[i - length] : 1)
  for (let i = 0; i < length + ahead; i++) {
    while (tail > head && at(queue[tail - 1]) >= at(i)) tail--
    queue[tail++] = i
    while (queue[head] < i - ahead) head++
    if (i >= ahead) held[i - ahead] = at(queue[head])
  }
  const fall = 1 - Math.exp(-5 / ahead)
  const rise = 1 - Math.exp(-1 / (release * rate))
  let gain = 1
  // A loop is walked twice, so that its first sample continues from its last.
  for (let pass = loops ? 0 : 1; pass < 2; pass++) {
    for (let i = 0; i < length; i++) {
      gain += (held[i] - gain) * (held[i] < gain ? fall : rise)
      if (pass) {
        left[i] = clamp(left[i] * gain, -ceiling, ceiling)
        right[i] = clamp(right[i] * gain, -ceiling, ceiling)
      }
    }
  }
  return sound
}

/** Loudness as the ear weighs it: the loudest 100 ms and the average, both in dB. */
export function loudness(sound) {
  const weigh = x => filter(filter(Float32Array.from(x), "treble", 1500, 0.71, 4), "high", 38, 0.5)
  const [l, r] = [weigh(sound.left), weigh(sound.right)]
  const window = Math.min(samples(0.1), l.length)
  const total = new Float64Array(l.length + 1)
  for (let i = 0; i < l.length; i++) total[i + 1] = total[i] + l[i] * l[i] + r[i] * r[i]
  let top = 0
  for (let i = window; i < total.length; i += 480) top = Math.max(top, (total[i] - total[i - window]) / window)
  return { peak: 10 * Math.log10(top + 1e-12), mean: 10 * Math.log10(total[l.length] / l.length + 1e-12) }
}
/** Bring the loudest 100 ms to a level, then keep the peaks safe. */
export function level(sound, db, ceiling = 0.89) {
  const gain = decibels(db - loudness(sound).peak)
  sound.each(x => scale(x, gain))
  return limit(sound, ceiling, 0.06)
}
/** Cut the silence at the end and fade what is left of the tail. */
export function trim(sound, floor = 0.0016, fade = 0.05) {
  let end = sound.length
  while (end > 1 && Math.abs(sound.left[end - 1]) < floor && Math.abs(sound.right[end - 1]) < floor) end--
  const size = Math.min(sound.length, end + samples(fade))
  const out = new Stereo(size)
  const slope = samples(fade)
  for (let i = 0; i < size; i++) {
    const gain = Math.min(1, (size - i) / slope)
    out.left[i] = sound.left[i] * gain
    out.right[i] = sound.right[i] * gain
  }
  return out
}
