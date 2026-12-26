import type { Course, Relief } from "./courses.ts"
import { crests, waves } from "./relief.ts"
import { bend, build, clamp, halfWidth, mix, rise, smooth, straight, table, type Segment } from "./road.ts"

// One long sweeper flows into the next, over small crests and through dips, so a good line needs hardly any brake. Only
// after the second crest the road folds back on itself where nobody expects it.
const segments: readonly Segment[] = [
  ...straight(20, 66, 0.16),
  ...bend(40, 130, 58, 0.23, 0.17),
  ...straight(28, 48, 0.1),
  ...bend(44, -96, 58, 0.24, 0.18),
  ...straight(28, 62, 0.21),
  ...bend(40, 84, 58, 0.12, 0.15),
  ...bend(52, -140, 62, 0.24, 0.2),
  ...straight(26, 74, 0.11),
  ...bend(22, -33, 32, 0.14, 0.12),
  ...straight(28, 66, 0.25),
  ...bend(40, 104, 62, 0.17, 0.12),
  ...straight(26, 50, 0.23),
  ...bend(38, -88, 48, 0.19, 0.17),
  ...straight(30, 104, 0.155),
  ...straight(40, 40, 0.06)
]

const road = build(segments, 244)

// How high the bank rises on the right and how far the ground drops on the left before the forest floor evens out.
const bank = [
  [0, 1.2], [110, 2.4], [210, 0.8], [330, 3], [440, 2.6], [560, 1], [680, 2.2], [790, 4], [850, 5], [930, 3.2],
  [1060, 1.2], [1180, 2.4], [1390, 1]
] as const
const drop = [
  [0, 0.4], [130, 1.6], [250, 0.3], [380, 0.2], [520, 2.4], [640, 0.8], [760, 0.4], [840, 0.2], [940, 2], [1050, 3],
  [1160, 0.6], [1390, 0.4]
] as const

/** A soft floor of needles that swells and sinks, with a bank on the right where the road was dug into the slope. */
function profile(s: number, u: number) {
  const out = Math.abs(u)
  const edge = halfWidth + 0.35
  if (out <= edge) return -0.02 - 0.05 * smooth(halfWidth - 0.05, edge, out)
  const d = out - edge
  const swell = waves(s * 0.05 + (u > 0 ? 40 : 11), u * 0.07, 2) * smooth(2, 9, d)
  const lumps = waves(s * 0.36 + 9, u * 0.36, 3) * 0.16 * smooth(0.8, 3.5, d)
  if (u > 0) {
    const ditch = 0.16 * Math.exp(-(((d - 0.8) / 0.45) ** 2))
    const height = table(bank, s)
    return -0.07 - ditch + height * smooth(0.9, 3 + 1.6 * height, d) + 0.05 * rise(d - 4, 2) + 0.7 * swell + lumps
  }
  const depth = table(drop, s)
  return -0.07 - 0.02 * d - depth * smooth(1.6, 5 + 2.4 * depth, d) - 0.04 * rise(d - 5, 2) + 0.7 * swell + lumps
}

/** A long slope under trees that falls the way the road does, with streams cut into it. */
const relief: Relief = {
  land(x, z, { rim, u, wild }) {
    const out = Math.max(0, Math.abs(u) - 20)
    const gully = 1 - crests(x * 0.006 + 3, z * 0.006 + 8, 3)
    const swell = waves(x * 0.035 + 7, z * 0.035, 3)
    const beside = rim + (u > 0 ? 0.16 : -0.13) * Math.min(out, 260) - gully * Math.min(9, out * 0.12) + swell * 1.6
    if (wild === 0) return beside
    const slope = 200 + clamp(z, -900, 900) * 0.19 + clamp(x, -600, 1500) * 0.11
    const ridges = 150 * crests(x * 0.0011 + 4, z * 0.0011, 4) * smooth(300, 1500, Math.hypot(x, z + 450))
    return mix(beside, slope + ridges - 9 * gully, wild)
  }
}

// The camera rides on the outside of the sharp left bend, where it can look around it.
const side = [
  [0, 1.5], [320, 1.5], [360, 0.9], [430, 1.5], [750, 1.5], [795, -0.7], [850, -0.7], [900, 1.6], [1390, 1.5]
] as const
const lift = [[0, 1.08], [750, 1.12], [795, 0.9], [850, 0.9], [900, 1.12], [1390, 1.1]] as const

const height = (17 * Math.PI) / 180
const azimuth = (-38 * Math.PI) / 180

export const forest: Course = {
  id: "forest",
  title: "Old Grove",
  road,
  start: 60,
  finish: 1215,
  stop: 1308,
  profile,
  relief,
  view: s => [table(side, s), table(lift, s)],
  evening: {
    sun: [Math.sin(azimuth) * Math.cos(height), Math.sin(height), -Math.cos(azimuth) * Math.cos(height)],
    sunlight: [14.6, 9.3, 4.8],
    zenith: [0.13, 0.22, 0.36],
    horizon: [0.5, 0.48, 0.44],
    glow: [1.25, 0.88, 0.52],
    ground: [0.13, 0.085, 0.05],
    clouds: { cover: [0.35, 0.45], base: 1500, depth: 900, size: 2600, ice: 0.5, seed: 0.7 },
    shelter: 0.8,
    haze: 0.0009,
    hazeDepth: 400,
    hazeLevel: 120,
    shafts: 6.5,
    wind: [0.6, 0.8, 2.5]
  }
}
