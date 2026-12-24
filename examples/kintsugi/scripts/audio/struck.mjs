import { add, clamp, filter, noise, rate, saturate, samples, scale, shape, silence } from "./dsp.mjs"

/**
 * Modal synthesis. A struck object rings at its own frequencies, and each dies away at its own speed. The force of the
 * contact goes through one resonator per mode, so a soft or a scraping contact sounds soft or scraping by itself.
 */
export function ring(force, modes, seconds) {
  const out = silence(seconds)
  for (const { hz, fade, gain } of modes) {
    if (hz > rate * 0.45) continue
    const w = (2 * Math.PI * hz) / rate
    const r = 10 ** (-3 / (fade * rate))
    const b1 = 2 * r * Math.cos(w)
    const b2 = -r * r
    const drive = gain * Math.sin(w)
    const end = Math.min(out.length, force.length + samples(fade * 1.4))
    let y1 = 0,
      y2 = 0
    for (let i = 0; i < end; i++) {
      const y = b1 * y1 + b2 * y2 + drive * (i < force.length ? force[i] : 0)
      y2 = y1
      y1 = y
      out[i] += y
    }
  }
  return out
}

/** The push of a contact: a half-sine whose length sets how bright the strike is, then tiny rebounds. */
export function contact(random, ms, { bounces = 0, grit = 0, seconds = 0.02 } = {}) {
  const out = silence(seconds + ms / 1000)
  let at = 0
  let size = 1
  for (let n = 0; n <= bounces; n++) {
    const length = Math.max(3, samples((ms / 1000) * (0.7 + 0.3 * size)))
    const from = samples(at)
    let sum = 0
    for (let i = 0; i < length; i++) sum += Math.sin((Math.PI * (i + 0.5)) / length) ** 1.5
    for (let i = 0; i < length && from + i < out.length; i++) {
      const rough = 1 + grit * (random.next() * 2 - 1)
      out[from + i] += (size * rough * Math.sin((Math.PI * (i + 0.5)) / length) ** 1.5) / sum
    }
    at += (ms / 1000) * random.range(1.6, 3.2)
    size *= random.range(0.25, 0.5)
  }
  return out
}

/** Ring modes of a thin shell of revolution: m(m²-1)/sqrt(m²+1), the series a cup or a hollow limb rings in. */
const shell = m => (m * (m * m - 1)) / Math.sqrt(m * m + 1) / 2.683
/**
 * The modes of a fired clay body. `quality` is how many cycles it rings: 500 for porcelain, 40 for porous raku ware.
 * Real pots are never quite round, so each mode is a pair a few hertz apart that beats.
 */
export function pottery(random, { hz, quality, top = 13000, tilt = 0.35, uneven = 0.006, rows = 3 }) {
  const modes = []
  for (let row = 0; row < rows; row++) {
    for (let m = 2; m < 16; m++) {
      const f = hz * Math.sqrt(shell(m) ** 2 + (row * 1.9) ** 2) * random.range(0.985, 1.015)
      if (f > top) break
      // The place it was struck gives every mode a random share.
      const share = Math.abs(Math.cos(m * random.range(0, Math.PI))) * 0.8 + 0.2
      const gain = (share * (f / hz) ** -tilt) / (1 + row * 0.6)
      const fade = clamp((2.2 * quality) / f, 0.006, 1.8) * random.range(0.75, 1.2)
      const split = 1 + uneven * random.range(0.4, 1.3)
      modes.push(
        { hz: f, fade, gain: gain * 0.6 },
        { hz: f * split, fade: fade * random.range(0.8, 1.1), gain: gain * 0.4 }
      )
    }
  }
  return modes
}

/** The dry tick of a hard contact in the air. */
export function click(random, { seconds = 0.004, low = 2500, high = 12000 } = {}) {
  const x = noise(seconds * 4, random)
  shape(x, t => Math.min(1, t / 0.0002) * Math.exp(-t / (seconds / 3)))
  return filter(filter(x, "high", low), "low", high)
}

/** A crack running through glaze: a burst of tiny fractures, dense at first. Each one kicks the body's own modes. */
export function fracture(random, { seconds, count, modes, sharp = 1 }) {
  const force = silence(seconds + 0.01)
  for (let i = 0; i < count; i++) {
    const at = seconds * random.next() ** 2.2
    const size = random.next() ** 2 * (1 - (0.6 * at) / seconds) * (random.next() < 0.5 ? -1 : 1)
    const from = samples(at)
    const width = Math.max(1, Math.round(random.range(1, 6) / sharp))
    for (let k = 0; k < width; k++) force[from + k] += size / width
  }
  const out = ring(force, modes, seconds + 0.5)
  return add(out, filter(filter(force.slice(), "high", 3200), "low", 13000), 0, 0.8)
}

/** One flying splinter: a tiny plate that clinks, bounces and settles. Returns every bounce in one buffer. */
export function shard(random, { hz, quality = 420, bounces = 3, gap = 0.09, seconds = 0.7 }) {
  const ratios = [1, 1.73, 2.33, 3.91, 4.11, 6.3]
  const modes = ratios.map(ratio => ({
    hz: hz * ratio * random.range(0.97, 1.03),
    gain: random.range(0.3, 1) * ratio ** -0.4,
    fade: clamp((2.2 * quality) / (hz * ratio), 0.01, 0.35)
  }))
  const force = silence(seconds)
  let at = 0
  let size = 1
  let wait = gap * random.range(0.7, 1.4)
  for (let i = 0; i <= bounces && at < seconds - 0.05; i++) {
    add(force, contact(random, random.range(0.05, 0.14)), at, size)
    at += wait
    const kept = random.range(0.45, 0.66)
    wait *= kept
    size *= kept
  }
  return ring(force, modes, seconds)
}

// Zeros of the Bessel functions: the ratios at which a round skin vibrates.
const skin = [
  [1, 1],
  [1.594, 0.55],
  [2.136, 0.42],
  [2.296, 0.5],
  [2.653, 0.26],
  [2.918, 0.3],
  [3.156, 0.16],
  [3.5, 0.2],
  [3.6, 0.22],
  [4.06, 0.12],
  [4.6, 0.1]
]
/**
 * A Japanese drum. The skin is stretched by the blow, so the pitch starts sharp and sinks. The air inside couples the
 * two skins, which adds the slow beat and the long boom under the slap.
 */
export function drum(
  random,
  { hz, fade = 0.9, blow = 1, drop = 0.35, slap = 0.5, edge = 0.25, warm = 1.4, seconds = fade * 1.5 }
) {
  const out = silence(seconds)
  const settle = 0.035 + 0.02 * (90 / hz)
  skin.forEach(([ratio, share], i) => {
    // A blow in the middle feeds the round modes, one near the rim feeds the others.
    const gain =
      (i === 0 ? 1 : i === 3 ? share * 0.9 : share * (0.35 + edge)) * random.range(0.8, 1.2) * blow ** (i * 0.18)
    const last = fade * (i === 0 ? 1 : 0.42 / ratio ** 0.7) * random.range(0.85, 1.1)
    for (const [detune, part] of i === 0
      ? [
          [1, 0.75],
          [1.018, 0.3]
        ]
      : [[1, 1]]) {
      let phase = random.range(-0.15, 0.15)
      const end = Math.min(out.length, samples(last * 1.5))
      for (let n = 0; n < end; n++) {
        const t = n / rate
        const f = hz * ratio * detune * (1 + drop * blow * Math.exp(-t / settle))
        phase += f / rate
        out[n] += gain * part * Math.min(1, t / 0.0012) * 10 ** ((-3 * t) / last) * Math.sin(2 * Math.PI * phase)
      }
    }
  })
  // The stick on the skin: a low thud of the leather and a short dry crack above it.
  const leather = shape(noise(0.12, random), t => Math.min(1, t / 0.0006) * Math.exp(-t / 0.016))
  add(out, filter(filter(leather, "band", hz * 4.2, 0.8), "low", 2400), 0, slap * 3.4 * blow)
  const stick = shape(noise(0.04, random), t => Math.min(1, t / 0.0002) * Math.exp(-t / 0.0045))
  add(out, filter(filter(stick, "high", 900), "low", 6500), 0, slap * 2.3 * blow ** 1.5)
  scale(out, blow)
  return warm > 0 ? saturate(out, warm) : out
}

/** The small, very tight drum that keeps time. */
export function shime(random, { hz = 390, blow = 1, seconds = 0.3 } = {}) {
  const out = drum(random, { hz, fade: 0.2, blow, drop: 0.08, slap: 0.75, edge: 0.7, warm: 0, seconds })
  const snap = shape(noise(0.05, random), t => Math.min(1, t / 0.0002) * Math.exp(-t / 0.006))
  add(out, filter(filter(snap, "band", 2700, 0.7), "low", 9000), 0, 1.5 * blow ** 1.6)
  return filter(out, "high", 180)
}

const wood = (random, hz, ratios, quality) =>
  ratios.map(([ratio, gain]) => ({
    hz: hz * ratio * random.range(0.99, 1.01),
    gain,
    fade: clamp((2.2 * quality) / (hz * ratio), 0.008, 0.3)
  }))
/** A stick on the wooden rim of a drum. */
export function rim(random, { hz = 760, blow = 1 } = {}) {
  const force = contact(random, 0.28, { bounces: 1, grit: 0.3 })
  const out = ring(
    force,
    wood(
      random,
      hz,
      [
        [1, 1],
        [1.62, 0.8],
        [2.71, 0.7],
        [4.2, 0.5],
        [6.1, 0.3]
      ],
      24
    ),
    0.2
  )
  return scale(add(out, click(random, { seconds: 0.003, low: 1800, high: 8000 }), 0, 0.25), blow)
}
/** Two bars of hard oak clapped together, the sound that opens a kabuki play. */
export function clappers(random, { hz = 1180, blow = 1 } = {}) {
  const force = contact(random, 0.11, { bounces: 1, grit: 0.4 })
  const bars = [
    ...wood(
      random,
      hz,
      [
        [1, 0.5],
        [1.93, 1],
        [2.76, 0.8],
        [3.9, 0.5],
        [5.4, 0.4]
      ],
      85
    ),
    ...wood(
      random,
      hz * 1.043,
      [
        [1, 0.4],
        [1.93, 0.9],
        [2.76, 0.6],
        [5.4, 0.3]
      ],
      85
    )
  ]
  return scale(add(ring(force, bars, 0.4), click(random, { seconds: 0.004, low: 2200, high: 11000 }), 0, 0.5), blow)
}
/** A hollow temple block. */
export function block(random, { hz = 700, blow = 1, hard = 0.35 } = {}) {
  const force = contact(random, hard, { grit: 0.1 })
  const out = ring(
    force,
    [
      { hz, gain: 1, fade: 0.11 },
      { hz: hz * 1.51, gain: 0.35, fade: 0.07 },
      { hz: hz * 2.57, gain: 0.4, fade: 0.035 },
      { hz: hz * 4.1, gain: 0.2, fade: 0.02 }
    ],
    0.25
  )
  return scale(add(out, click(random, { seconds: 0.002, low: 1500, high: 7000 }), 0, 0.06), blow)
}

/** Bronze. The partials of a standing bell, each a pair that beats slowly. */
export function bell(
  random,
  { hz, fade, ratios = [1, 2.74, 5.13, 8.02, 11.3, 14.9], beat = 1.6, tilt = 0.55, soft = 0.25, seconds = fade }
) {
  const force = contact(random, soft, { grit: 0.15 })
  const modes = ratios.flatMap((ratio, i) => {
    const gain = ratio ** -tilt * random.range(0.8, 1.15)
    const last = fade / ratio ** 0.62
    const split = beat * (1 + i * 0.7) * random.range(0.8, 1.2)
    return [
      { hz: hz * ratio, fade: last, gain: gain * 0.6 },
      { hz: hz * ratio + split, fade: last * 0.93, gain: gain * 0.45 }
    ]
  })
  return ring(force, modes, seconds)
}
/** A small hand gong of the festival, struck with deer horn. */
export const kane = (random, { hz = 2140, blow = 1, open = true } = {}) =>
  scale(
    bell(random, {
      hz,
      fade: open ? 0.9 : 0.12,
      ratios: [1, 1.48, 2.09, 2.92, 3.71, 4.63],
      beat: 7,
      tilt: 0.25,
      soft: 0.09,
      seconds: open ? 1 : 0.2
    }),
    blow
  )
/** The great bell of a temple, struck by a hanging log. */
export const temple = (random, { hz, fade = 6, seconds = 5 }) =>
  bell(random, {
    hz,
    fade,
    ratios: [1, 1.98, 2.62, 3.06, 3.93, 5.1, 6.38, 7.71],
    beat: 0.7,
    tilt: 0.02,
    soft: 0.6,
    seconds
  })
