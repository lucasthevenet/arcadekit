import { random as seeded } from "../../world/noise.ts"
import { knock } from "./blows.ts"
import {
  around,
  blend,
  grit,
  hiss,
  lay,
  leveled,
  peak,
  sampleRate,
  shaped,
  silence,
  struck,
  wander,
  type Random,
  type Wave
} from "./synth.ts"

/** The speed in m/s at which the sounds of wheels and cloth were made. Other speeds play them faster or slower. */
export const drawnAt = 20

/** Four hard wheels over the stones of the asphalt: grit through a wooden board, stronger and weaker by the metre. */
function wheels(random: Random) {
  const seconds = 3.7
  const stones = around(grit(seconds, 1400, random), "lowpass", 2600, 0.6)
  const board = around(around(grit(seconds, 900, random), "bandpass", 310, 0.9), "lowpass", 900)
  const ground = around(around(hiss(seconds, random), "lowpass", 420), "highpass", 70)
  const patches = wander(seconds, 7, random)
  const grain = wander(seconds, 60, random)
  const mixed = blend([1, leveled(stones)], [0.9, leveled(board)], [0.8, leveled(ground)])
  return leveled(shaped(mixed, (_, i) => 0.6 + 0.45 * patches[i]! + 0.35 * grain[i]!))
}

/** What a turning wheel sings. No wheel is quite round, so the tone is a narrow noise and not a note. */
function hum(random: Random) {
  const seconds = 2.2
  const out = silence(seconds)
  for (const size of [0.0708, 0.0716, 0.0724, 0.0731]) {
    const turns = Math.round((seconds * drawnAt) / (Math.PI * size))
    for (let harmonic = 1; harmonic <= 8; harmonic++) {
      const strength = wander(seconds, 9, random)
      const level = (harmonic < 3 ? 0.6 : 1) / harmonic ** 0.4
      // A pointer that turns a little for every sample costs far less than a sine for each.
      const step = (2 * Math.PI * turns * harmonic) / out.length
      const [cos, sin, phase] = [Math.cos(step), Math.sin(step), random() * 2 * Math.PI]
      let [x, y] = [Math.cos(phase), Math.sin(phase)]
      for (let i = 0; i < out.length; i++) {
        const s = strength[i]!
        out[i]! += y * s * s * level
        const turned = x * cos - y * sin
        y = x * sin + y * cos
        x = turned
      }
    }
  }
  return leveled(out)
}

/** Plain noise with more low than high, to be cut to size by the filters it plays through. */
const air = (random: Random) =>
  leveled(blend([0.12, hiss(5.3, random)], [1, around(hiss(5.3, random), "lowpass", 900, 0.5)]))

/** Air around a helmet: a deep flutter that comes in bursts, and a rush above it. */
function wind(random: Random, gusts: Wave) {
  const seconds = gusts.length / sampleRate
  const bursts = wander(seconds, 11, random)
  const noise = hiss(seconds, random)
  const deep = around(around(noise, "lowpass", 170), "highpass", 45)
  const rush = around(around(noise, "lowpass", 1100, 0.5), "highpass", 260, 0.5)
  const mixed = blend([1, shaped(leveled(deep), (_, i) => bursts[i]! ** 1.6 * 1.5)], [0.75, leveled(rush)])
  return leveled(shaped(mixed, (_, i) => 0.45 + 0.8 * gusts[i]!))
}

/** A loose shirt: one flap after another, some of them sharp. */
function cloth(random: Random) {
  const seconds = 4.7
  const out = silence(seconds)
  const mood = wander(seconds, 2.2, random)
  for (let t = 0; t < seconds; t += 0.036 + 0.055 * random()) {
    const [fade, sharp] = [0.011 + 0.014 * random(), random() ** 2]
    const flap = shaped(hiss(0.12, random), t => Math.min(1, t / 0.0025) * Math.exp(-t / fade))
    const body = blend(
      [1, around(flap, "bandpass", 260 + 240 * random(), 0.8)],
      [0.35 * sharp, around(flap, "highpass", 1800)]
    )
    const strength = 0.3 + mood[Math.min(mood.length - 1, Math.round(t * sampleRate))]!
    lay(out, body, t, strength * (0.5 + 0.5 * random()), true)
  }
  return leveled(out, 0.14)
}

/** Wheels pushed sideways: the scrape of urethane that skips and catches many times a second. */
function scrub(random: Random) {
  const seconds = 3.1
  const chatter = wander(seconds, 85, random)
  const waves = wander(seconds, 9, random)
  const rough = around(
    around(blend([1, hiss(seconds, random)], [3, grit(seconds, 5000, random)]), "highpass", 700),
    "lowpass",
    5200
  )
  const body = around(rough, "bandpass", 1500, 0.7)
  const low = around(hiss(seconds, random), "bandpass", 330, 0.8)
  const mixed = blend([0.55, leveled(rough)], [1, leveled(body)], [0.45, leveled(low)])
  return leveled(shaped(mixed, (_, i) => (0.35 + chatter[i]!) * (0.65 + 0.5 * waves[i]!)))
}

/** Wheels that slide have a voice too: each of them sticks and slips near a pitch of its own, hoarse in its own way. */
function squeal(random: Random, pitches: readonly number[]) {
  const seconds = 2.9
  const out = silence(seconds)
  const breath = around(hiss(seconds, random), "lowpass", 260)
  const most = peak(breath)
  const cycle = Float32Array.from({ length: 1024 }, (_, i) => {
    const a = (i / 1024) * 2 * Math.PI
    return Math.sin(a) + 0.5 * Math.sin(2 * a + 0.6) + 0.34 * Math.sin(3 * a + 1.9) + 0.16 * Math.sin(5 * a)
  })
  for (const pitch of pitches) {
    const [bend, voice] = [wander(seconds, 28, random), wander(seconds, 11, random)]
    const phase = silence(seconds)
    let turns = 0
    for (let i = 0; i < phase.length; i++) {
      phase[i] = turns
      turns += (pitch * (0.98 + 0.04 * bend[i]!)) / sampleRate
    }
    // A whole number of turns, or the last wave would not meet the first.
    const fit = (cycle.length * Math.round(turns)) / turns
    for (let i = 0; i < phase.length; i++) {
      const tone = cycle[Math.floor(phase[i]! * fit) % cycle.length]!
      out[i]! += tone * voice[i]! ** 2 * (0.6 + (0.7 * breath[i]!) / most)
    }
  }
  return leveled(out)
}

/** The locked tyres of a car: the same voice from bigger wheels, and the rubber that is torn off. */
function skid(random: Random) {
  const cry = squeal(random, [516, 547, 623, 911])
  const torn = around(hiss(cry.length / sampleRate, random), "bandpass", 1300, 0.6)
  return leveled(blend([1, cry], [0.4, leveled(torn)]))
}

/** Jeans, shirt and board on asphalt after a fall. */
function scrape(random: Random) {
  const seconds = 3.3
  const chunks = wander(seconds, 21, random)
  const fabric = around(around(hiss(seconds, random), "bandpass", 900, 0.5), "highpass", 250)
  const grains = around(grit(seconds, 700, random), "bandpass", 2100, 0.8)
  const mixed = blend([1, leveled(fabric)], [0.7, leveled(grains)])
  const out = leveled(shaped(mixed, (_, i) => 0.18 + chunks[i]! ** 2))
  for (let t = 0.1; t < seconds; t += 0.17 + 0.4 * random())
    lay(out, knock(random, 190 + 90 * random()), t, 0.4 * random(), true)
  return leveled(out)
}

/** Dust and small stones at the edge of the asphalt, which jump up under the wheels. */
function gravel(random: Random) {
  const seconds = 3.1
  const patches = wander(seconds, 13, random)
  const stones = around(around(grit(seconds, 420, random), "bandpass", 1700, 0.6), "lowpass", 5200)
  const dust = around(around(hiss(seconds, random), "bandpass", 2600, 0.5), "highpass", 700)
  const mixed = blend([1, leveled(stones)], [0.6, leveled(dust)])
  return leveled(shaped(mixed, (_, i) => 0.4 + 0.8 * patches[i]!))
}

/** Dry needles break one by one, light and high, on a carpet that brushes past. */
function needles(random: Random) {
  const seconds = 3.5
  const heaps = wander(seconds, 17, random)
  const cracks = around(grit(seconds, 1100, random), "highpass", 2600)
  const snaps = around(grit(seconds, 130, random), "bandpass", 1500, 1.4)
  const carpet = around(around(hiss(seconds, random), "bandpass", 3600, 0.5), "highpass", 1200)
  const mixed = blend([1, leveled(cracks)], [0.7, leveled(snaps)], [0.6, leveled(carpet)])
  return leveled(shaped(mixed, (_, i) => 0.3 + heaps[i]!))
}

/** Four cylinders, each a little different, through an exhaust. */
function engine(random: Random) {
  const seconds = 2
  const out = silence(seconds)
  const count = 144
  const cylinders = [1, 0.82, 0.94, 0.73]
  const stroke = struck(0.09, [
    [118, 0.5, 0.012],
    [262, 1, 0.012],
    [540, 1, 0.009],
    [960, 0.7, 0.005],
    [1720, 0.3, 0.003]
  ])
  for (let n = 0; n < count; n++) {
    lay(out, stroke, ((n + 0.05 * random()) / count) * seconds, cylinders[n % 4]! * (0.9 + 0.2 * random()), true)
  }
  const breath = shaped(around(hiss(seconds, random), "bandpass", 420, 0.7), () => 0.5)
  return leveled(around(blend([1, leveled(out)], [0.25, leveled(breath)]), "highpass", 130))
}

/** Car tyres: a broad roar, and in it the tread that sings, by which the ear knows that a car has passed. */
function tyres(random: Random) {
  const seconds = 2.7
  const noise = hiss(seconds, random)
  const roar = around(noise, "bandpass", 880, 0.6)
  const low = around(noise, "bandpass", 210, 0.7)
  const tread = [612, 958, 1390].map(hertz => [0.5, leveled(around(noise, "bandpass", hertz, 14))] as const)
  return leveled(blend([1, leveled(roar)], [0.45, leveled(low)], ...tread))
}

const own = (seed: number) => seeded(0x5ea51de + seed)
const gusts = () => wander(6.1, 1.3, own(1))

/** Every loop of the ride. One wave is heard in the middle, two are left and right. */
export const loops = {
  wheels: () => [wheels(own(2))],
  hum: () => [hum(own(3))],
  air: () => [air(own(4)), air(own(5))],
  wind: () => [wind(own(6), gusts()), wind(own(7), gusts())],
  cloth: () => [cloth(own(8))],
  scrub: () => [scrub(own(9))],
  squeal: () => [squeal(own(10), [742, 801, 838, 1190])],
  scrape: () => [scrape(own(11))],
  engine: () => [engine(own(12))],
  tyres: () => [tyres(own(13))],
  skid: () => [skid(own(16))],
  gravel: () => [gravel(own(14))],
  needles: () => [needles(own(15))]
} satisfies Record<string, () => readonly Wave[]>
export type Loop = keyof typeof loops
