import { convolve, dice, filter, rate, samples, scale, shape, silence, Stereo } from "./dsp.mjs"

// Impulse responses are noise that fades at its own speed in each band, behind a few distinct early reflections.
const bands = [
  [90, 0.5],
  [180, 0.7],
  [360, 0.7],
  [720, 0.7],
  [1450, 0.7],
  [2900, 0.7],
  [5800, 0.7],
  [11000, 0.7]
]
function response(seed, { length, delay, decays, colour, early, spread }) {
  const random = dice(seed)
  const out = new Stereo(samples(length))
  for (const side of ["left", "right"]) {
    bands.forEach(([hz, q], i) => {
      const x = silence(length - delay)
      // Reflections thicken over the first tenth of a second. Sparse early on, a wash later.
      for (let n = 0; n < x.length; n++) {
        const density = Math.min(1, 0.04 + n / rate / 0.09)
        if (random.next() < density) x[n] = (random.next() * 2 - 1) / Math.sqrt(density)
      }
      filter(filter(x, "band", hz, q), "band", hz, q)
      shape(x, t => 10 ** ((-3 * t) / decays[i]) * Math.min(1, t / spread))
      const from = samples(delay)
      for (let n = 0; n < x.length && from + n < out.length; n++) out[side][from + n] += x[n] * colour[i]
    })
  }
  for (const [at, gain, pan, hz] of early) {
    const tap = silence(0.004)
    tap[0] = gain
    filter(tap, "low", hz)
    out.add(tap, at, 1, pan)
  }
  let energy = 0
  for (let i = 0; i < out.length; i++) energy += out.left[i] ** 2 + out.right[i] ** 2
  return out.each(x => scale(x, Math.SQRT2 / Math.sqrt(energy)))
}

const rooms = {
  /** A wooden hall for the music: warm, two seconds. */
  hall: {
    length: 2.6,
    delay: 0.021,
    spread: 0.02,
    decays: [1.3, 1.6, 2.0, 2.1, 1.9, 1.5, 1.0, 0.6],
    colour: [0.12, 0.26, 0.55, 0.9, 1, 0.85, 0.55, 0.28],
    early: [
      [0.011, 0.9, -0.6, 5200],
      [0.017, 0.75, 0.7, 4600],
      [0.026, 0.6, 0.25, 3800],
      [0.037, 0.5, -0.35, 3000]
    ]
  },
  /** Open water with hills far behind it: a dry foreground, a soft echo, a dark tail. */
  lake: {
    length: 2.2,
    delay: 0.034,
    spread: 0.12,
    decays: [1.7, 1.7, 1.6, 1.4, 1.1, 0.8, 0.45, 0.25],
    colour: [0.16, 0.3, 0.66, 1, 1, 0.75, 0.4, 0.14],
    early: [
      [0.0046, 1.3, 0.15, 7000],
      [0.082, 0.42, -0.7, 2600],
      [0.131, 0.36, 0.75, 2100],
      [0.213, 0.26, -0.3, 1600]
    ]
  },
  /** The hard surfaces right next to a fighter. It makes a dry model sound like an object in the world. */
  near: {
    length: 0.34,
    delay: 0.004,
    spread: 0.004,
    decays: [0.3, 0.3, 0.27, 0.24, 0.2, 0.17, 0.13, 0.08],
    colour: [0.12, 0.22, 0.4, 0.65, 1, 1.1, 0.9, 0.5],
    early: [
      [0.0021, 1, -0.5, 9000],
      [0.0033, 0.85, 0.6, 8000],
      [0.0061, 0.6, -0.2, 6500],
      [0.0094, 0.5, 0.45, 5600]
    ]
  }
}
const built = new Map()
/** A room answers a sound on the left and one on the right differently, or everything in the middle would be mono. */
const room = name => {
  if (!built.has(name)) {
    const right = { ...rooms[name], early: rooms[name].early.map(([at, gain, pan, hz]) => [at * 1.07, gain, -pan, hz]) }
    built.set(name, [response(`${name}, left`, rooms[name]), response(`${name}, right`, right)])
  }
  return built.get(name)
}

/** Send a sound into a room and mix what comes back with the dry signal. A loop's tail wraps to its start. */
export function place(sound, sends) {
  const tail = sound.loops ? 0 : Math.max(...Object.keys(sends).map(name => room(name)[0].length))
  const out = new Stereo(sound.length + tail, sound.loops).layer(sound)
  for (const [name, gain] of Object.entries(sends)) {
    const [left, right] = room(name)
    out.layer(convolve(sound.left, left), 0, gain * Math.SQRT1_2)
    out.layer(convolve(sound.right, right), 0, gain * Math.SQRT1_2)
  }
  return out
}
