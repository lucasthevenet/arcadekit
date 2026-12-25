import type { Beside, Relief } from "./courses.ts"
import { crests, wave, waves } from "./relief.ts"
import { lower, mix, smooth, table, type Road } from "./road.ts"

// The land of Cape Road: an old mountain that the sea cuts off.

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
const farShore = (z: number) => table(shoreline, z)

/** Coves and points at three sizes, in metres. They grow with the distance from which they are seen. */
function coves(x: number, z: number, away: number) {
  const wide = 1 + smooth(900, 5000, away) * 3
  const coarse = wave(z * 0.0047 + 3.1, x * 0.0016) * 30 + wave(z * 0.0135 + 8.2, x * 0.006) * 13
  return coarse * wide + waves(z * 0.041, x * 0.03 + 5, 3) * 9
}

/** The hills far from the road, `inland` metres from the shore. Water has cut them into spurs that run down to it. */
function hills(x: number, z: number, inland: number) {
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
function cliff(x: number, z: number, inland: number) {
  if (inland < 0) return Math.max(-30, inland * 0.45 - 0.4)
  // Ledges: the face is steep, then it rests for a few metres, then it is steep again.
  const step = 15 + 5 * wave(x * 0.02, z * 0.02 + 40)
  const climbed = inland * mix(1.5, 2.3, 0.5 + 0.5 * wave(x * 0.013 + 9, z * 0.013))
  const part = climbed / step
  const whole = Math.floor(part)
  return (whole + mix(part - whole, smooth(0.12, 0.88, part - whole), 0.75)) * step - 0.4
}

/** Where bare rock stands out of the slope, 0 to 1. */
const outcrop = (x: number, z: number) => smooth(0.1, 0.45, wave(x * 0.021 + 60, z * 0.021))

/** The slope the road was cut into, `u` metres right of it, measured from the level of the road. */
function slope(x: number, z: number, u: number) {
  const uneven = wave(x * 0.006 + 2, z * 0.006 + 7)
  if (u > 0) {
    const r = Math.max(0, u - 5)
    const top = 74 + 38 * uneven
    const climb = top * (1 - Math.exp((-r * (0.36 + 0.1 * uneven)) / top))
    const gully = (1 - crests(x * 0.0085 + 0.4 * uneven, z * 0.0085 + 3, 4)) * Math.min(17, r * 0.16)
    const face = outcrop(x, z) * smooth(9, 26, r) * (2.8 + 3.2 * waves(x * 0.13, z * 0.13, 4))
    const broken = (crests(x * 0.05 + 7, z * 0.05, 3) - 0.4) * Math.min(3.4, r * 0.13)
    return 1.4 + climb - gully + face + broken + waves(x * 0.07, z * 0.07, 4) * Math.min(1.9, r * 0.09)
  }
  const l = Math.max(0, -u - 9)
  const gully = (1 - crests(x * 0.011 + 0.5 * uneven, z * 0.011 + 9, 4)) * Math.min(13, l * 0.16)
  const lumps = waves(x * 0.06 + 4, z * 0.06, 4) * Math.min(2.6, l * 0.12)
  return -0.4 - l * (0.64 + 0.1 * uneven) - gully + lumps
}

/** A slope whose level follows the road, hills and headlands further out, and the sea that cuts all of them off. */
export function capes(road: Road): Relief {
  const points = Array.from({ length: Math.floor(road.length) + 1 }, (_, s) => road.at(s))
  const north = points.reduce((least, p) => Math.min(least, p.z), Infinity)
  const south = points.reduce((most, p) => Math.max(most, p.z), -Infinity)

  // The shore lies as far from the road as a slope needs to come down from it.
  const step = 10
  const start = north - 600
  const raw = Array.from({ length: Math.ceil((south - north + 1200) / step) + 1 }, (_, i) => {
    // The road runs north all the way, so it crosses each line of latitude once.
    const { x, y } = points.find(p => p.z <= start + i * step) ?? points.at(-1)!
    const foot = 10 + y * 0.19
    return x - Math.max(60, (y - foot) / 0.66 + foot * 0.6 + 6)
  })
  const reach = 9
  const coastline = Float32Array.from(raw, (_, i) => {
    let sum = 0
    let weight = 0
    for (let k = -reach; k <= reach; k++) {
      const w = 1 + Math.cos((k / (reach + 1)) * Math.PI)
      sum += w * raw[Math.max(0, Math.min(raw.length - 1, i + k))]!
      weight += w
    }
    const z = start + i * step
    const wild = Math.max(smooth(south + 60, south + 560, z), smooth(north - 90, north - 560, z))
    return mix(sum / weight, farShore(z), wild)
  })
  const end = start + (coastline.length - 1) * step
  function shoreAt(z: number) {
    if (z <= start || z >= end) return farShore(z)
    const f = (z - start) / step
    const i = Math.min(coastline.length - 2, Math.floor(f))
    return mix(coastline[i]!, coastline[i + 1]!, f - i)
  }
  function shore(x: number, z: number) {
    const slant = (shoreAt(z + 25) - shoreAt(z - 25)) / 50
    const away = Math.max(0, north - z, z - south)
    return (x - shoreAt(z)) / Math.sqrt(1 + slant * slant) + coves(x, z, away)
  }

  function land(x: number, z: number, { u, level, wild }: Beside) {
    const inland = shore(x, z)
    let y = 0
    if (wild < 1) {
      // The slope stays dry as far as the shore. Beside the road that takes a low shelf, so the sea stays in view, and
      // further off a hill.
      const rising = inland * mix(0.06, 0.42, smooth(25, 110, Math.abs(u)))
      const lumps = waves(x * 0.02 + 5, z * 0.02, 4) * Math.min(9, rising * 0.3)
      const shelf = 1.2 + 80 * (1 - Math.exp(-rising / 80)) + lumps
      y += (1 - wild) * -lower(-level - slope(x, z, u), -shelf, 6)
    }
    if (wild > 0) y += wild * hills(x, z, inland)
    // The rock face at the shore cuts all of it off.
    return lower(y, cliff(x, z, inland), 5)
  }

  return { land, shore, bare: (x, z, u) => outcrop(x, z) * 0.3 * smooth(13, 26, Math.abs(u)) }
}
