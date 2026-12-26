import type { Cue } from "../../game/platform.ts"
import { mix, smooth } from "../../road/road.ts"
import { random as seeded } from "../../world/noise.ts"
import {
  blend,
  draw,
  filter,
  grit,
  hiss,
  lay,
  outdoors,
  peak,
  sampleRate,
  shaped,
  silence,
  struck,
  type Mode,
  type Random,
  type Wave
} from "./synth.ts"

const turn = 2 * Math.PI
const own = (seed: number) => seeded(0x1a571194 + seed)

/** Pitch in hertz, counted in semitones from the A above middle C. Everything with a pitch keeps to D major. */
const note = (semitones: number) => 440 * 2 ** (semitones / 12)
const [D3, A3, D4, Fs4, A4, B4, Cs5, D5, E5, Fs5, A5, D6] = [-19, -12, -7, -3, 0, 2, 4, 5, 7, 9, 12, 17].map(note) as [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number
]
const [G3, B3] = [-14, -10].map(note) as [number, number]

/** Something hollow and wooden is hit. */
export function knock(random: Random, pitch: number): Wave {
  const modes = [1, 2.57, 4.3, 7.1].map((ratio, i): Mode => {
    return [pitch * ratio * (0.97 + 0.06 * random()), 0.45 * 0.8 ** i, 0.055 / (1 + i * 0.8)]
  })
  const touch = draw(0.3, t => Math.min(1, t / 0.0006) * (random() - 0.5) * Math.exp(-t / 0.0022))
  return blend([1, struck(0.3, modes)], [1, touch])
}

/** Trucks and axles ring for a moment. */
const clink = (random: Random) =>
  struck(
    0.3,
    [2140, 3370, 4890, 6310].map(hertz => [
      hertz * (0.93 + 0.14 * random()),
      0.15 + 0.2 * random(),
      0.018 + 0.05 * random()
    ])
  )

/** A soft heavy thing meets the ground: a falling tone, a dull burst and the slap of the skin. */
function thud(random: Random, weight = 1) {
  const noise = hiss(0.4, random)
  const dull = shaped(filter(noise, "lowpass", 780), t => Math.exp(-t / (0.03 * weight)))
  const slap = shaped(filter(noise, "bandpass", 1500, 0.7), t => Math.min(1, t / 0.001) * Math.exp(-t / 0.011))
  const [low, drop] = [78 / weight, 95]
  const tone = draw(0.4, t => {
    const phase = low * t + drop * 0.03 * (1 - Math.exp(-t / 0.03))
    return Math.sin(turn * phase) * Math.exp(-t / (0.075 * weight)) * Math.min(1, t / 0.002)
  })
  return blend([0.8, tone], [2.1, dull], [0.9, slap])
}

const partials: readonly Mode[] = [
  [1, 1, 1],
  [1.004, 0.5, 0.9],
  [2, 0.42, 0.55],
  [3.01, 0.17, 0.33],
  [4.13, 0.08, 0.2],
  [6.4, 0.04, 0.09]
]
const soft = (wave: Wave, attack: number) => shaped(wave, t => (t < attack ? smooth(0, attack, t) : 1))

/** A small warm bell. */
const bell = (hertz: number, fade: number) =>
  soft(
    struck(
      fade * 5,
      partials.map(([ratio, level, share]) => [hertz * ratio, level, fade * share])
    ),
    0.005
  )

/** A soft held chord note that swells and lets go. */
function pad(hertz: number, seconds: number) {
  const modes = [1, 2, 3, 4].flatMap((h): Mode[] => [
    [hertz * h, h ** -1.7, 2.2 / h],
    [hertz * h * 1.0035, 0.8 * h ** -1.7, 2.2 / h, h]
  ])
  return shaped(soft(struck(seconds, modes), 0.07), t => smooth(0, 0.7, seconds - t))
}

type Score = readonly (readonly [seconds: number, gain: number, wave: Wave])[]
function play(seconds: number, score: Score) {
  const out = silence(seconds)
  for (const [at, gain, wave] of score) lay(out, wave, at, gain)
  return out
}

/** The last few hundredths fade, so no sound is ever cut off, and all of them peak at the same height. */
function finished(waves: readonly Wave[]): readonly Wave[] {
  const gain = 0.9 / Math.max(...waves.map(peak))
  return waves.map(wave => {
    const seconds = wave.length / sampleRate
    return shaped(wave, t => gain * smooth(0, 0.03, seconds - t))
  })
}

function points() {
  return outdoors(
    play(1.3, [
      [0, 0.55, bell(D5, 0.16)],
      [0.06, 1, bell(A5, 0.2)]
    ]),
    0.7,
    0.12
  )
}

function overtake() {
  const rise = [D5, Fs5, A5, D6].map((pitch, i) => [i * 0.075, 0.6 + 0.13 * i, bell(pitch, 0.17 + 0.03 * i)] as const)
  return outdoors(play(1.8, [...rise, [0, 0.35, pad(D4, 0.9)], [0.15, 0.3, pad(A4, 1)]]), 0.9, 0.14)
}

function finish() {
  const chords: Score = [
    ...[G3, B3, D4, A4].map(pitch => [0, 0.3, pad(pitch, 1.1)] as const),
    ...[D3, A3, D4, Fs4, E5].map(pitch => [0.52, 0.32, pad(pitch, 2.5)] as const)
  ]
  const tune: Score = [
    [0, 0.5, bell(D5, 0.25)],
    [0.17, 0.5, bell(E5, 0.25)],
    [0.34, 0.55, bell(Fs5, 0.25)],
    [0.52, 0.9, bell(A5, 0.5)],
    [0.86, 0.4, bell(D6, 0.45)]
  ]
  return outdoors(play(3.6, [...chords, ...tune]), 1.4, 0.16)
}

function lost() {
  const chords: Score = [
    ...[B3, D4, Fs4, A4].map(pitch => [0, 0.3, pad(pitch, 1.2)] as const),
    ...[G3, B3, D4, Fs4].map(pitch => [0.6, 0.3, pad(pitch, 2)] as const)
  ]
  return outdoors(
    play(3, [...chords, [0, 0.5, bell(Fs5, 0.3)], [0.3, 0.45, bell(Cs5, 0.3)], [0.6, 0.6, bell(B4, 0.5)]]),
    1.2,
    0.16
  )
}

/** Two pushes with the foot: a sole scrapes over the asphalt, the board takes the weight. */
function start(random: Random) {
  const rough = filter(filter(hiss(0.4, random), "highpass", 500), "lowpass", 3600)
  const sole = shaped(rough, t => Math.exp(-(((t - 0.13) / 0.05) ** 2)) + 0.3 * Math.exp(-(((t - 0.21) / 0.05) ** 2)))
  const step = (at: number, gain: number): Score => [
    [at, 1.1 * gain, sole],
    [at + 0.05, 0.3 * gain, thud(random, 0.7)],
    [at + 0.34, 0.35 * gain, knock(random, 128)]
  ]
  return outdoors(play(1.4, [...step(0, 0.75), ...step(0.58, 1)]), 0.4, 0.06)
}

function warning() {
  const block = (pitch: number) =>
    soft(
      struck(0.25, [
        [pitch, 1, 0.032],
        [pitch * 1.52, 0.5, 0.032]
      ]),
      0.001
    )
  return [
    play(0.42, [
      [0, 1, block(1245)],
      [0.115, 0.9, block(988)]
    ])
  ]
}

/** Two horns of one car, falling in pitch while it goes by. */
function horn() {
  const pitch = (t: number) => mix(1.07, 0.9, smooth(0.2, 0.46, t))
  const voices = [note(-1), note(3)].flatMap(base =>
    Array.from({ length: 11 }, (_, i) => {
      const hertz = base * (i + 1)
      return {
        step: (turn * hertz) / sampleRate,
        level: (i + 1) ** -0.75 * (1 + 1.6 * Math.exp(-(((hertz - 2100) / 900) ** 2)))
      }
    })
  )
  let phase = 0
  const blown = draw(1.5, t => {
    phase += pitch(t)
    if (t > 0.75) return 0
    const press =
      smooth(0, 0.02, t) *
      smooth(0, 0.07, 0.72 - t) *
      mix(0.55, 1, smooth(0, 0.28, t)) *
      mix(1, 0.45, smooth(0.32, 0.6, t))
    return voices.reduce((sum, v) => sum + Math.sin(v.step * phase) * v.level, 0) * press
  })
  return outdoors(filter(blown, "lowpass", 3400), 0.9, 0.14)
}

/** Air pushed aside by a car: high first, deep last. */
function pass(random: Random) {
  const noise = hiss(0.9, random)
  const band = (hertz: number, at: number, width: number, gain: number) =>
    [
      gain,
      shaped(filter(noise, "bandpass", hertz, 0.9), t => Math.exp(-(((t - at) / (t < at ? width : width * 2)) ** 2)))
    ] as const
  return outdoors(
    blend(band(2400, 0.15, 0.05, 0.5), band(950, 0.18, 0.06, 1), band(380, 0.22, 0.08, 1.5), band(130, 0.27, 0.1, 2.2)),
    0.4,
    0.08
  )
}

const jolt = (random: Random): Score => [
  [0, 1, thud(random, 0.72)],
  [0.018, 0.5, knock(random, 205)],
  [0.07, 0.25, clink(random)]
]

/** A part of a car: its lowest tone in hertz, the seconds it rings, how far it bends, and how much is loose on it. */
interface Panel {
  readonly pitch: number
  readonly ring: number
  readonly bend: number
  readonly loose: number
}
const bonnet: Panel = { pitch: 74, ring: 0.17, bend: 1, loose: 0.25 }
const tailgate: Panel = { pitch: 112, ring: 0.075, bend: 0.4, loose: 0.1 }
const door: Panel = { pitch: 131, ring: 0.1, bend: 0.55, loose: 1 }

/** Somebody hits the tin of a car. It booms, gives way in a few steps, and what is loose on it shakes for a while. */
function tin(random: Random, { pitch, ring, bend, loose }: Panel) {
  const modes = Array.from({ length: 16 }, (_, i): Mode => {
    return [pitch * (1 + i) ** 1.27 * (0.95 + 0.1 * random()), (1 + i) ** -0.25, ring / (1 + 0.22 * i), 6 * random()]
  })
  const sheet = soft(struck(0.7, modes), 0.002)
  const steps = [0.012, 0.027, 0.041, 0.066, 0.093].map((at, i) => {
    return [at + 0.008 * random(), (i % 2 ? 0.6 : -0.6) * bend * 0.8 ** i, sheet] as const
  })
  const crackle = shaped(filter(grit(0.2, 2600, random), "bandpass", 1500, 0.5), t => Math.exp(-t / 0.035))
  const shakes = [0.03, 0.075, 0.11, 0.17, 0.21, 0.28, 0.36].map((at, i) => {
    return [at + 0.01 * random(), 0.5 * loose * 0.8 ** i, clink(random)] as const
  })
  return play(0.75, [[0, 1, sheet], ...steps, [0, 2.4, thud(random, 1.1)], [0, 9 * bend, crackle], ...shakes])
}

/** Somebody comes down on the asphalt and slides on for a moment. */
function landing(random: Random) {
  const cloth = filter(hiss(0.5, random), "bandpass", 1000, 0.6)
  const slides = shaped(cloth, t => smooth(0, 0.03, t) * Math.exp(-t / 0.11))
  return play(0.6, [[0, 1, thud(random, 1.15)], [0.01, 1.3, slides]])
}

/** The same beside the road: the ground takes the blow, and what grows on it is crushed. */
function softer(random: Random) {
  const straw = filter(grit(0.4, 1900, random), "highpass", 2300)
  const crushed = shaped(straw, t => smooth(0, 0.02, t) * Math.exp(-t / 0.09))
  return play(0.6, [[0, 1, filter(thud(random, 1.35), "lowpass", 480)], [0, 2.2, crushed]])
}

const tap = (pitch: number, fade: number) =>
  soft(
    struck(0.3, [
      [pitch, 1, fade],
      [pitch * 3.9, 0.3, fade * 0.17]
    ]),
    0.001
  )

/** What the mixer of ArcadeKit plays when something happens in the game or in a menu. */
export const cues = {
  move: () => finished([play(0.12, [[0, 1, tap(Fs5, 0.014)]])]),
  choose: () =>
    finished([
      play(0.4, [
        [0, 0.7, tap(D5, 0.035)],
        [0.055, 1, tap(A5, 0.05)]
      ])
    ]),
  back: () =>
    finished([
      play(0.4, [
        [0, 0.8, tap(A5, 0.03)],
        [0.055, 1, tap(D5, 0.045)]
      ])
    ]),
  points: () => finished(points()),
  overtake: () => finished(overtake()),
  finish: () => finished(finish()),
  lost: () => finished(lost()),
  start: () => finished(start(own(1))),
  warning: () => finished(warning()),
  horn: () => finished(horn()),
  pass: () => finished(pass(own(2))),
  bump: () => finished(outdoors(play(0.5, jolt(own(3))), 0.3, 0.06)),
  dent: () => finished(outdoors(play(0.8, [...jolt(own(3)), [0, 0.5, tin(own(4), door)]]), 0.3, 0.06))
} satisfies Record<Cue, () => readonly Wave[]>

/** A gull far off: a few cries that rise fast and sink slowly. */
function gull(random: Random) {
  const cry = (seconds: number, high: number) => {
    let phase = 0
    return draw(seconds + 0.05, t => {
      const x = t / seconds
      phase += (high * (0.66 + 0.34 * smooth(0, 0.16, x) - 0.3 * smooth(0.25, 1, x))) / sampleRate
      const voice = [1, 0.8, 0.5, 0.3, 0.15].reduce(
        (sum, level, i) => sum + level * Math.sin(turn * phase * (i + 1)),
        0
      )
      return voice * smooth(0, 0.08, x) * smooth(0, 0.35, 1 - x) * (0.8 + 0.2 * Math.sin(turn * 46 * t))
    })
  }
  const cries = [0.42, 0.3, 0.27, 0.24, 0.22].map(
    (seconds, i) => [0.44 * i + 0.1 * random(), 1 - 0.13 * i, cry(seconds, 1380 - 50 * i)] as const
  )
  return outdoors(filter(play(3.6, cries), "lowpass", 2500), 1.5, 0.35)
}

/** One whistled note that glides from one pitch to another. */
const chirp = (seconds: number, from: number, to: number) =>
  draw(
    seconds,
    t => Math.sin(turn * (from * t + ((to - from) * t * t) / (2 * seconds))) * Math.sin((Math.PI * t) / seconds) ** 1.5
  )

/** A bunting on a wire: quick equal notes and a long one. */
function song(random: Random) {
  const quick = Array.from(
    { length: 7 },
    (_, i) => [i * 0.135, 0.35 + 0.09 * i, chirp(0.075, 4700 + 90 * random(), 3950)] as const
  )
  return outdoors(play(2.4, [...quick, [0.99, 0.7, chirp(0.42, 3480, 3400)]]), 1.1, 0.25)
}

/** A wren between walls: whistles that tumble down, slower and slower. The place adds the echo. */
function wren(random: Random) {
  const score: [number, number, Wave][] = []
  for (let i = 0, at = 0; i < 15; i++) {
    const [length, pitch] = [0.075 + 0.009 * i, 5400 * 0.938 ** i * (0.98 + 0.04 * random())]
    score.push([at, 0.55 + 0.45 * Math.sin((Math.PI * (i + 1)) / 17), chirp(length, pitch * 1.16, pitch * 0.86)])
    at += length + 0.025 + 0.006 * i
  }
  return outdoors(play(3.8, score), 0.9, 0.12)
}

/** A hawk far up: one hoarse cry that sinks. */
function hawk(random: Random) {
  const seconds = 1.5
  const breath = filter(hiss(seconds, random), "bandpass", 3000, 1.2)
  let phase = 0
  const cry = draw(seconds, (t, i) => {
    const x = t / seconds
    phase += (2950 * (0.8 + 0.2 * smooth(0, 0.09, x) - 0.3 * smooth(0.3, 1, x))) / sampleRate
    const voice = Math.sin(turn * phase) + 0.45 * Math.sin(turn * phase * 2 + 0.5) + 1.4 * breath[i]!
    return voice * smooth(0, 0.05, x) * smooth(0, 0.6, 1 - x) * (0.75 + 0.25 * Math.sin(turn * 63 * t))
  })
  return outdoors(filter(play(2.8, [[0, 1, cry]]), "lowpass", 4200), 1.4, 0.3)
}

/** A thrush: a long clear note, then a handful that whirl around each other, and the same again from another pitch. */
function thrush(random: Random) {
  const phrase = (start: number, low: number) => [
    [start, 0.8, chirp(0.42, low, low * 1.004)] as const,
    ...[1.5, 1.26, 1.68, 1.34, 1.87, 1.42].map((ratio, i) => {
      const pitch = low * ratio * (0.99 + 0.02 * random())
      return [start + 0.4 + 0.085 * i, 0.75 - 0.09 * i, chirp(0.1, pitch, pitch * 0.94)] as const
    })
  ]
  return outdoors(play(4.4, [...phrase(0, 2050), ...phrase(1.9, 2480)]), 1.3, 0.3)
}

/** A tit says its two notes, the second lower and longer. */
const tit = () => outdoors(play(1.7, [[0, 0.9, chirp(0.36, 4050, 3960)], [0.44, 0.8, chirp(0.46, 3420, 3380)]]), 0.9, 0.18)

/** A woodpecker drums on a hollow trunk some way off. */
function woodpecker(random: Random) {
  const hits = Array.from({ length: 17 }, (_, i): readonly [number, number, Wave] => {
    return [i * 0.062 - 0.0009 * i * i, Math.sin((Math.PI * (i + 2)) / 20), knock(random, 820)]
  })
  return outdoors(filter(play(2.2, hits), "lowpass", 2600), 1.2, 0.35)
}

/** What the ride plays on its own, at a moment inside a picture. */
export const blows = {
  /** One axle over a seam in the road. */
  seam: () => {
    const random = own(5)
    const click = shaped(
      filter(hiss(0.05, random), "bandpass", 1900, 0.6),
      t => Math.min(1, t / 0.0007) * Math.exp(-t / 0.0055)
    )
    return finished([
      play(0.16, [
        [0, 0.8, knock(random, 142)],
        [0, 1.6, click],
        [0, 0.08, clink(random)]
      ])
    ])
  },
  /** The wheels take hold again at the end of a slide. */
  grip: () => {
    let phase = 0
    const chirp = draw(0.16, t => {
      phase += mix(1050, 620, smooth(0, 0.09, t)) / sampleRate
      return (
        (Math.sin(turn * phase) + 0.5 * Math.sin(turn * phase * 2) + 0.4 * Math.sin(turn * phase * 3)) *
        Math.exp(-t / 0.03) *
        smooth(0, 0.004, t)
      )
    })
    const rough = shaped(filter(hiss(0.16, own(6)), "bandpass", 1900, 0.7), t => Math.exp(-t / 0.028))
    return finished([
      play(0.3, [
        [0, 0.4, chirp],
        [0, 1.2, rough],
        [0.035, 0.7, knock(own(7), 120)]
      ])
    ])
  },
  bonnet: () => finished(outdoors(tin(own(14), bonnet), 0.4, 0.07)),
  tailgate: () => finished(outdoors(tin(own(15), tailgate), 0.4, 0.07)),
  door: () => finished(outdoors(tin(own(16), door), 0.4, 0.07)),
  /** The board hits something hard, or jumps over the road by itself. */
  board: () => finished([play(0.3, [[0, 1, knock(own(17), 205)], [0.004, 0.4, clink(own(18))]])]),
  road: () => finished([landing(own(19))]),
  soil: () => finished([softer(own(20))]),
  gull: () => finished(gull(own(8))),
  song: () => finished(song(own(9))),
  wren: () => finished(wren(own(10))),
  hawk: () => finished(hawk(own(11))),
  thrush: () => finished(thrush(own(12))),
  tit: () => finished(tit()),
  woodpecker: () => finished(woodpecker(own(13)))
} satisfies Record<string, () => readonly Wave[]>
export type Blow = keyof typeof blows
