/** What everything sounds like. */
import { glide, key, loop, lowpass, noise, once, sampleRate, saw, sine, square, strike } from "./synth.ts"

/** The engine from a standstill to past a cruise. The mix slides from one gear to the next with the speed. */
export const gears = [44, 66, 99, 148].map((hz, gear) => loop(`gear-${gear}`, 1, () => {
  const soften = lowpass(), hiss = noise(gear + 1), air = lowpass()
  return t => {
    const body = saw(hz, t) + saw(hz * 1.01, t) * 0.7 + square(hz / 2, t, 0.3) * 0.6
    return soften(body, 260 + gear * 190) * 0.5 + air(hiss(), 900 + gear * 700) * (0.12 + gear * 0.08) + sine(hz * 6.02, t) * 0.03 * gear
  }
}))

export const afterburner = loop("afterburner", 1.5, () => {
  const hiss = noise(9), low = lowpass(), high = lowpass()
  return t => low(hiss(), 420) * 2.2 + high(hiss(), 3800) * (0.3 + 0.1 * sine(31, t)) + sine(38, t) * 0.25
})

/** A craft close by. */
export const rival = loop("rival", 1, () => {
  const hiss = noise(5), air = lowpass(), soften = lowpass()
  return t => soften(saw(117, t) + saw(119, t), 700) * 0.45 + air(hiss(), 2400) * 0.35
})

const chime = (name: string, notes: readonly number[], gap: number, fall: number) =>
  once(name, notes.length * gap + fall * 4, () => t =>
    notes.reduce((sum, note, i) => {
      const at = t - i * gap, hz = key(note)
      return sum + strike(at, fall) * (sine(hz, at) * 0.5 + sine(hz * 2, at) * 0.18 + sine(hz * 3.01, at) * 0.08)
    }, 0) * 0.6)

export const ready = chime("ready", [-12], 0, 0.12)
export const go = chime("go", [0, 7, 12], 0.015, 0.3)
export const lap = chime("lap", [3, 7, 10], 0.08, 0.16)
export const record = chime("record", [3, 7, 10, 15, 19, 22], 0.07, 0.24)
export const flag = chime("flag", [-9, -2, 3, 7, 10, 15, 19], 0.11, 0.5)

export const boost = once("boost", 0.9, () => {
  const rise = glide(120, 1500, 0.9), hiss = noise(3), air = lowpass()
  return t => strike(t, 0.35, 0.03) * (rise(t) * 0.35 + air(hiss(), 600 + 5000 * t) * 0.9)
})

export const clang = once("clang", 0.8, () => {
  const hiss = noise(7), grit = lowpass()
  const partials = [211, 387, 563, 871, 1290, 1777]
  return t => partials.reduce((sum, hz, i) => sum + sine(hz, t) * strike(t, 0.22 / (1 + i * 0.5)), 0) * 0.16
    + grit(hiss(), 2600) * strike(t, 0.1) * 1.4
})

export const thud = once("thud", 0.4, () => {
  const fall = glide(170, 48, 0.4), hiss = noise(8), grit = lowpass()
  return t => fall(t) * strike(t, 0.12) * 0.8 + grit(hiss(), 900) * strike(t, 0.05)
})

export const flameout = once("flameout", 1.4, () => {
  const fall = glide(520, 40, 1.4), hiss = noise(4), air = lowpass()
  return t => strike(t, 0.6) * (Math.sign(fall(t)) * 0.12 + air(hiss(), 2400 * Math.exp(-t * 3)) * 0.8)
})

/** A tape running backwards. */
export const rewound = once("rewound", 0.75, () => {
  const rise = glide(260, 2400, 0.75), hiss = noise(6), air = lowpass()
  return t => (rise(t) * 0.12 * square(24, t, 0.6) + air(hiss(), 3000) * 0.4) * Math.min(1, t * 6) * (t < 0.7 ? 1 : 0)
})

/** Eight bars that go around. Each bar has a root and a chord, in semitones from A. */
const bars: readonly { readonly root: number; readonly chord: readonly number[] }[] = [
  { root: -36, chord: [0, 3, 7, 10] }, { root: -40, chord: [-4, 0, 3, 7] },
  { root: -33, chord: [-9, -5, -2, 3] }, { root: -38, chord: [-2, 2, 5, 10] },
  { root: -36, chord: [0, 3, 7, 12] }, { root: -40, chord: [-4, 0, 3, 8] },
  { root: -43, chord: [-7, 0, 5, 8] }, { root: -41, chord: [-5, -1, 2, 7] }
]
const beat = 60 / 116
const arpeggio = [0, 2, 1, 3, 2, 1, 3, 2]

export const music = loop("music", bars.length * 4 * beat, () => {
  const bassline = lowpass(), pad = lowpass(), pluck = lowpass(), hiss = noise(2), snare = lowpass()
  const echo = new Float32Array(Math.round(beat * 0.75 * sampleRate))
  let head = 0
  return t => {
    const beats = t / beat
    const { root, chord } = bars[Math.floor(beats / 4) % bars.length]!
    const inBeat = beats % 1 * beat
    // The bass and the chords duck under the kick.
    const pump = 0.35 + 0.65 * Math.min(1, inBeat / 0.22)

    const eighth = beats * 2 % 1 * beat / 2
    const bassHz = key(root + (Math.floor(beats * 2) % 2 ? 12 : 0))
    const bass = bassline(saw(bassHz, t) + square(bassHz * 1.005, t) * 0.5, 180 + 900 * strike(eighth, 0.09)) * 0.5

    const wide = chord.reduce((sum, note) => sum + saw(key(note - 12) * 1.004, t) + saw(key(note - 12) * 0.996, t), 0)
    const chords = pad(wide, 700 + 500 * sine(1 / (16 * beat), t)) * 0.055

    const step = Math.floor(beats * 4), inStep = beats * 4 % 1 * beat / 4
    const arpHz = key(chord[arpeggio[step % arpeggio.length]!]! + (step % 16 > 11 ? 12 : 0))
    const lead = pluck(square(arpHz, t, 0.35), 900 + 2600 * strike(inStep, 0.05)) * strike(inStep, 0.11) * 0.2
    const delayed = echo[head]!
    echo[head] = lead + delayed * 0.45
    head = (head + 1) % echo.length

    const kick = Math.sin(2 * Math.PI * (46 * inBeat - 9 * Math.exp(-inBeat * 34))) * strike(inBeat, 0.13) * 0.75
    const backbeat = Math.floor(beats) % 2 ? inBeat : -1
    const rush = hiss()
    const clap = snare(rush, 4200) * strike(backbeat, 0.09) * 0.75
    const hat = (rush - snare(0, 4200)) * strike((beats * 2 + 1) % 2 / 2 * beat, 0.03) * 0.07
    return Math.tanh(((bass + chords) * pump + lead + delayed * 0.5) + kick + clap + hat) * 0.8
  }
}, 0.05)
