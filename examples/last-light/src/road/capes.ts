import { crests, wave, waves } from "./relief.ts"
import { mix, smooth } from "./road.ts"
import { table } from "./coast.ts"

/** Where the shore runs beyond both ends of the road: [north, east] in metres. What juts west is a headland. */
const shoreline = [
  [-20000, -6900], [-13500, -5200], [-10400, -7300], [-7600, -1650], [-5700, -2900], [-4300, -260], [-3150, -1010],
  [-2450, 150], [-1900, -430], [-1560, -60], [900, -330], [2600, -700], [6000, -500]
] as const

/** How high the hills behind the shore grow, by the same measure. */
const crest = [
  [-20000, 1050], [-10400, 860], [-7600, 640], [-5700, 560], [-4300, 460], [-3150, 330], [-2450, 260], [-1900, 118],
  [-1500, 170], [-900, 230], [-300, 330], [400, 420], [2600, 500], [6000, 500]
] as const

/** East of this the land begins, before the waves have bitten coves out of it. */
export const farShore = (z: number) => table(shoreline, z)

/** Coves and points at three sizes, in metres. They grow with the distance from which they are seen. */
export function coves(x: number, z: number, away: number) {
  const wide = 1 + smooth(900, 5000, away) * 3
  const coarse = wave(z * 0.0047 + 3.1, x * 0.0016) * 30 + wave(z * 0.0135 + 8.2, x * 0.006) * 13
  return coarse * wide + waves(z * 0.041, x * 0.03 + 5, 3) * 9
}

/** The hills far from the road, `inland` metres from the shore. Water has cut them into spurs that run down to it. */
export function hills(x: number, z: number, inland: number) {
  const top = table(crest, z)
  const c = Math.max(0, inland)
  const steep = 0.42 + 0.14 * wave(z * 0.0021 + 4, 1.5)
  const body = top * (1 - Math.exp((-c * steep) / top))
  const bend = waves(x * 0.0011 + 20, z * 0.0011, 2) * 0.55
  const spurs = crests(z * 0.0021 + bend, x * 0.00085 + bend, 3)
  // Old mountains: broad backs with a few valleys, and no peaks.
  const backs = 0.5 + 0.5 * waves(x * 0.00052 + 7, z * 0.00068, 3)
  const mountains = smooth(500, 3800, c) * top * (0.85 * backs + 0.1 * crests(x * 0.0009 + bend, z * 0.0011, 3))
  return 16 + body * (0.76 + 0.32 * spurs) + mountains + waves(x * 0.011, z * 0.011, 3) * 8 * smooth(0, 200, c)
}

/** Height of the rock face that rises from the water, `inland` metres behind its foot. */
export function cliff(x: number, z: number, inland: number) {
  if (inland < 0) return Math.max(-30, inland * 0.45 - 0.4)
  // Ledges: the face is steep, then it rests for a few metres, then it is steep again.
  const step = 15 + 5 * wave(x * 0.02, z * 0.02 + 40)
  const climbed = inland * mix(1.5, 2.3, 0.5 + 0.5 * wave(x * 0.013 + 9, z * 0.013))
  const part = climbed / step
  const whole = Math.floor(part)
  return (whole + mix(part - whole, smooth(0.12, 0.88, part - whole), 0.75)) * step - 0.4
}

/** Where bare rock stands out of the slope, 0 to 1. The shape of the land and its colour both ask. */
export const outcrop = (x: number, z: number) => smooth(0.1, 0.45, wave(x * 0.021 + 60, z * 0.021))
