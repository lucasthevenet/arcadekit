import { add, clamp, drift, ease, filter, noise, rate, samples, scale, shape, silence, sweep } from "./dsp.mjs"

const names = { C: 0, "C#": 1, D: 2, Eb: 3, E: 4, F: 5, "F#": 6, G: 7, "G#": 8, Ab: 8, A: 9, Bb: 10, B: 11 }
/** Hertz of a note such as "Eb4". */
export function pitch(note) {
  const [, name, octave] = /^([A-G](?:b|#)?)(\d)$/.exec(note) ?? []
  if (!name) throw new Error(`Unknown note ${note}`)
  return 440 * 2 ** ((names[name] + 12 * (Number(octave) + 1) - 69) / 12)
}
const cents = c => 2 ** (c / 1200)

/** Reading between two samples of a delay line. A plain curve would eat the high partials on every round trip. */
const phases = 512
const taps = 8
const between = new Float64Array((phases + 1) * taps)
for (let p = 0; p <= phases; p++) {
  for (let k = 0; k < taps; k++) {
    const x = k - 3 - p / phases
    const window = Math.cos((Math.PI * x) / (taps + 0.4)) ** 2
    between[p * taps + k] = (Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * window
  }
  const sum = between.subarray(p * taps, (p + 1) * taps).reduce((a, b) => a + b, 0)
  for (let k = 0; k < taps; k++) between[p * taps + k] /= sum
}

/**
 * A plucked string as a delay line that loses its high partials every round trip. `bend` is a function of seconds in
 * cents, which moves the bridge side the way a player presses the string. `buzz` lets the string touch the bridge, so
 * its length changes with its swing. That is the sawari of a shamisen: the overtones bloom after the pluck.
 */
export function string(random, { hz, seconds, fade, bright = 0.5, pick = 0.13, hard = 0.6, buzz = 0, bend = () => 0 }) {
  const out = silence(seconds)
  for (const [detune, last, part] of [
    [1, fade, 0.62],
    [1.0009, fade * 0.55, 0.5]
  ]) {
    const period = rate / (hz * detune)
    const size = 1 << Math.ceil(Math.log2(period * 1.25 + 8))
    const line = new Float32Array(size)
    // A short string goes round more often, so it may lose less each time.
    const damp = clamp((0.5 - 0.46 * bright) * Math.min(1.2, (220 / hz) ** 0.7), 0.008, 0.5)
    const keep = 10 ** ((-3 * period) / rate / last)
    // The plectrum lets go of a bent string: a step, softened by the tip, with a dip where the tip held it.
    const force = silence(0.03)
    const tip = Math.max(2, Math.round((1 - hard) * 26 + 2))
    const dip = Math.max(1, Math.round(period * pick))
    for (let i = 0; i < tip; i++) {
      const push = (Math.sin((Math.PI * (i + 0.5)) / tip) / tip) * 2.4
      force[i] += push
      if (i + dip < force.length) force[i + dip] -= push
    }
    for (let i = 0; i < period && i < force.length; i++) force[i] += (random.next() * 2 - 1) * 0.055 * hard
    let last1 = 0
    let ratio = 1
    let swing = 0
    for (let i = 0; i < out.length; i++) {
      if (i % 24 === 0) ratio = cents(-bend(i / rate))
      const delay = period * ratio - damp - buzz * Math.max(0, swing) * period * 0.02
      const spot = i - delay
      const base = Math.floor(spot)
      const row = Math.round((spot - base) * phases) * taps
      let read = 0
      for (let k = 0; k < taps; k++) read += line[(base - 3 + k + size) & (size - 1)] * between[row + k]
      const soft = (1 - damp) * read + damp * last1
      last1 = read
      const y = keep * soft + (i < force.length ? force[i] : 0)
      line[i & (size - 1)] = y
      swing = y
      out[i] += y * part
    }
  }
  return out
}

const box = (x, peaks) => {
  const body = silence(x.length / rate)
  for (const [hz, q, gain] of peaks) add(body, filter(x.slice(), "band", hz, q), 0, gain)
  return body
}
/** The long zither: ivory on silk over a hollow paulownia body. Rings for seconds. */
export function koto(random, { note, seconds = 3.2, blow = 1, bend }) {
  const hz = pitch(note)
  const fade = clamp(4.6 * (220 / hz) ** 0.45, 1.4, 6)
  const x = string(random, {
    hz,
    seconds,
    fade,
    bright: 0.72 + 0.2 * blow,
    pick: 0.09 + 0.05 * random.next(),
    hard: 0.45 + 0.45 * blow,
    bend
  })
  const out = add(
    scale(x.slice(), 0.85),
    box(x, [
      [118, 3, 0.7],
      [205, 3.5, 0.8],
      [340, 4, 0.55],
      [610, 4, 0.4],
      [1250, 3, 0.35],
      [2600, 2, 0.3]
    ])
  )
  const tick = shape(noise(0.03, random), t => Math.min(1, t / 0.0003) * Math.exp(-t / 0.0028))
  add(out, filter(filter(tick, "band", 3400, 0.8), "high", 900), 0, 0.22 * blow)
  return scale(filter(out, "high", 60), blow)
}
/** The three-stringed lute. Its plectrum strikes the skin along with the string, so every note is also a drum. */
export function shamisen(random, { note, seconds = 0.9, blow = 1, bend, mute = 1 }) {
  const hz = pitch(note)
  const x = string(random, {
    hz,
    seconds,
    fade: clamp(1.5 * (220 / hz) ** 0.4, 0.5, 2) * mute,
    bright: 0.86,
    pick: 0.045 + 0.02 * random.next(),
    hard: 0.72 + 0.25 * blow,
    buzz: 0.8,
    bend
  })
  const out = add(
    scale(x.slice(), 0.5),
    box(x, [
      [290, 4, 0.7],
      [540, 4, 0.8],
      [980, 3, 0.85],
      [1750, 2.5, 0.8],
      [3100, 2, 0.6]
    ])
  )
  const skin = silence(0.12)
  let phase = 0
  for (let i = 0; i < skin.length; i++) {
    const t = i / rate
    phase += (268 * (1 + 0.25 * Math.exp(-t / 0.008))) / rate
    skin[i] = Math.min(1, t / 0.0006) * Math.exp(-t / 0.018) * Math.sin(2 * Math.PI * phase)
  }
  add(out, skin, 0, 0.3 * blow)
  const slap = shape(noise(0.05, random), t => Math.min(1, t / 0.0002) * Math.exp(-t / 0.0045))
  add(out, filter(filter(slap, "band", 2100, 0.6), "low", 7500), 0, 0.42 * blow ** 1.3)
  const end = seconds - 0.03
  return scale(
    shape(filter(out, "high", 110), t => 1 - ease(end, seconds, t)),
    blow
  )
}

/**
 * The bamboo flute. A steady tone would sound like an organ, so the breath drives everything: noise pushed through
 * narrow resonances of the pipe, harmonics that flutter on their own, a burst of air at the start, a pitch that is
 * scooped up from below and a shake of the head that grows towards the end of a long note.
 */
export function flute(random, { note, seconds, blow = 0.7, scoop = 90, shake = 1, burst = 0.6, fall = 25, air = 1 }) {
  const hz = pitch(note)
  const total = seconds + 0.25
  const out = silence(total)
  const wander = drift(random, 2.3)
  const flutter = Array.from({ length: 9 }, () => drift(random, random.range(9, 17)))
  const rateOfShake = random.range(4.6, 5.3)
  const depth = t => shake * ease(0.35, 1.1, t) * ease(0, 0.4, seconds - t + 0.25)
  const breath = t => {
    const rise = ease(0, 0.05 + 0.09 * (1 - burst), t)
    const swell = 0.72 + 0.28 * Math.sin(Math.PI * clamp(t / seconds, 0, 1) ** 0.8)
    const end = 1 - ease(seconds - 0.12, seconds + 0.16, t)
    return rise * swell * end * (1 + 0.16 * depth(t) * Math.sin(2 * Math.PI * rateOfShake * t))
  }
  const tune = t =>
    -scoop * Math.exp(-t / 0.055) +
    5 * wander(t) -
    fall * ease(seconds - 0.16, seconds + 0.1, t) +
    22 * depth(t) * Math.sin(2 * Math.PI * rateOfShake * t - 0.6)
  const strength = [1, 0.42, 0.34, 0.15, 0.1, 0.055, 0.035, 0.02, 0.012]
  strength.forEach((share, k) => {
    if (hz * (k + 1) > 14000) return
    let phase = random.next()
    for (let i = 0; i < out.length; i++) {
      const t = i / rate
      phase += (hz * (k + 1) * cents(tune(t))) / rate
      const b = breath(t) * (1 + (0.05 + 0.045 * k) * flutter[k](t))
      out[i] += share * (0.35 + 0.65 * blow) ** (k * 0.7) * b ** (1 + k * 0.42) * Math.sin(2 * Math.PI * phase)
    }
  })
  // Breath: narrow noise around each harmonic, open noise above, and the explosive start called muraiki.
  const x = noise(total, random)
  for (const [k, share, q] of [
    [1, 0.9, 22],
    [2, 0.6, 18],
    [3, 0.5, 14],
    [4, 0.35, 10]
  ]) {
    const band = sweep(x, "band", t => hz * k * cents(tune(t)), q)
    add(
      out,
      shape(band, t => breath(t) * (1 + 2.2 * burst * Math.exp(-t / 0.07))),
      0,
      share * 0.55 * air
    )
  }
  const open = filter(filter(noise(total, random), "band", clamp(hz * 4.4, 1800, 4200), 0.5), "low", 8500)
  add(
    out,
    shape(open, t => breath(t) ** 1.4 * (0.35 + 3.2 * burst * Math.exp(-t / 0.045))),
    0,
    0.15 * air
  )
  return scale(filter(out, "high", 160), blow)
}

/** One bowed string: a sawtooth is what a bow draws from a string. The body and the bow's own noise make it wood. */
function player(random, { hz, seconds, attack, release, press, shake, tremolo, out }) {
  const offset = random.range(0, 0.018)
  const off = random.gauss() * 5
  const wander = drift(random, 1.7)
  const flutter = drift(random, 11)
  const rock = random.range(4.7, 5.9)
  const quiver = random.range(0.92, 1.08) * tremolo
  let phase = random.next()
  let low = 0,
    low2 = 0
  const from = samples(offset)
  for (let i = from; i < out.length; i++) {
    const t = (i - from) / rate
    const f =
      hz *
      cents(off + 4 * wander(t) + 3 * flutter(t) + shake * ease(0.25, 0.8, t) * 13 * Math.sin(2 * Math.PI * rock * t))
    const step = f / rate
    phase += step
    if (phase >= 1) phase -= 1
    let saw = 2 * phase - 1
    if (phase < step) {
      const p = phase / step
      saw -= 2 * p - p * p - 1
    } else if (phase > 1 - step) {
      const p = (phase - 1) / step
      saw -= p * p + 2 * p + 1
    }
    let env = Math.min(1, t / attack) ** 0.7 * (1 - ease(seconds - release, seconds, t))
    if (tremolo) env *= 0.35 + 0.65 * Math.abs(Math.sin(Math.PI * quiver * t)) ** 0.7
    // Pressing harder opens the tone. The scrape of the hair is loudest while the string sticks.
    const open = 1 - Math.exp((-2 * Math.PI * (500 + 4200 * press * env ** 1.5)) / rate)
    const scrape = (random.next() * 2 - 1) * (0.05 + 0.32 * Math.exp(-t / 0.03)) * (0.4 + phase)
    low += ((saw + scrape) * env - low) * open
    low2 += (low - low2) * open
    out[i] += low2
  }
}
/** A section of low strings. `tremolo` is bow strokes per second, or 0. */
export function bowed(
  random,
  { note, seconds, players = 5, blow = 0.7, attack = 0.18, release = 0.25, shake = 0.7, tremolo = 0 }
) {
  const out = silence(seconds + 0.05)
  const hz = pitch(note)
  for (let i = 0; i < players; i++) player(random, { hz, seconds, attack, release, press: blow, shake, tremolo, out })
  scale(out, blow / Math.sqrt(players))
  filter(out, "peak", 215, 1.4, 4)
  filter(out, "peak", 430, 1.6, 3)
  filter(out, "peak", 1100, 1.2, -4)
  filter(out, "peak", 2300, 1.3, 3)
  return filter(filter(out, "high", 45), "treble", 5200, 0.7, -9)
}

/** Free reeds of the court mouth organ: a chord that swells and fades with one breath, without a beginning. */
export function reeds(random, { notes, seconds, blow = 0.5 }) {
  const out = silence(seconds)
  for (const note of notes) {
    const hz = pitch(note) * cents(random.gauss() * 2.5)
    const wave = drift(random, 0.9)
    for (let k = 1; k <= 7; k++) {
      if (hz * k > 12000) break
      let phase = random.next()
      const share = [1, 0.62, 0.42, 0.3, 0.16, 0.1, 0.06][k - 1]
      for (let i = 0; i < out.length; i++) {
        const t = i / rate
        phase += (hz * k) / rate
        const swell = Math.sin(Math.PI * clamp(t / seconds, 0, 1) ** 0.9) ** 1.3
        out[i] += share * swell ** (1 + k * 0.25) * (1 + 0.12 * wave(t)) * Math.sin(2 * Math.PI * phase)
      }
    }
  }
  return scale(out, blow / notes.length)
}
