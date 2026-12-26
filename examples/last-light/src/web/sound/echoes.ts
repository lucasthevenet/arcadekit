import { smooth } from "../../road/road.ts"
import { random as seeded } from "../../world/noise.ts"
import { blend, draw, filter, hiss, lay, peak, shaped, silence, type Random, type Wave } from "./synth.ts"

// What a single clap leaves behind in a place. Played through one of these, any sound seems to happen there.

/** Two walls throw it to and fro, duller each time, until it drowns in what the whole cut gives back. */
function walls(random: Random) {
  const out = silence(1.7)
  for (let t = 0.034 + 0.01 * random(); t < 1.2; t *= 1.28 + 0.16 * random()) {
    const fade = 0.004 + 0.05 * t
    const clap = shaped(hiss(6 * fade, random), t => Math.exp(-t / fade))
    lay(out, filter(clap, "lowpass", 5200 / (1 + 5 * t)), t, (random() < 0.5 ? -1 : 1) * Math.exp(-t / 0.38))
  }
  const rest = draw(1.7, t => (random() * 2 - 1) * smooth(0.02, 0.12, t) * Math.exp(-t / 0.3))
  return blend([1, out], [0.35, filter(rest, "lowpass", 2400)])
}

/** A thousand trunks give back a little each, and the needles swallow what is high. */
function trunks(random: Random) {
  const rest = draw(0.9, t => (random() * 2 - 1) * smooth(0, 0.012, t) * smooth(0.9, 0.6, t) * Math.exp(-t / 0.15))
  return filter(filter(rest, "lowpass", 1500), "highpass", 180)
}

function heard(make: (random: Random) => Wave, seed: number): readonly Wave[] {
  const ears = [make(seeded(0x0ec40 + seed)), make(seeded(0x0ec41 + seed))]
  const gain = 0.9 / Math.max(...ears.map(peak))
  return ears.map(ear => shaped(ear, () => gain))
}

export const echoes = {
  walls: () => heard(walls, 0),
  trunks: () => heard(trunks, 2)
} satisfies Record<string, () => readonly Wave[]>
export type Echo = keyof typeof echoes
