import { waves } from "./relief.ts"
import type { Course } from "./courses.ts"
import { build, halfWidth, mix, smooth, type Segment } from "./road.ts"

/** A bend eases in, holds its radius and eases out again. Positive radii turn right. */
const bend = (ease: number, radius: number, hold: number, enter: number, leave: number): readonly Segment[] => [
  [ease, 1 / radius, enter],
  [hold, 1 / radius, leave]
]
const straight = (ease: number, length: number, grade: number): readonly Segment[] => [
  [ease, 0, grade],
  [length, 0, grade]
]

// The road leaves the hills towards the sun, winds into two gullies and out again, and ends along the shore. It never
// turns more than a right angle away from the coast, so it cannot cross itself.
const segments: readonly Segment[] = [
  ...straight(30, 38, 0.155),
  ...bend(26, -92, 24, 0.17, 0.165),
  ...straight(24, 40, 0.2),
  ...bend(22, 57, 42, 0.175, 0.155),
  ...straight(22, 26, 0.19),
  ...bend(20, -36, 29, 0.165, 0.13),
  ...straight(22, 98, 0.22),
  ...bend(26, 86, 56, 0.185, 0.17),
  ...straight(26, 30, 0.205),
  ...bend(20, 41, 22, 0.165, 0.14),
  ...bend(30, -40, 44, 0.135, 0.13),
  ...straight(22, 90, 0.215),
  ...bend(22, 65, 24, 0.18, 0.17),
  ...straight(22, 32, 0.2),
  ...bend(26, -124, 38, 0.18, 0.175),
  ...straight(24, 118, 0.165),
  ...straight(40, 44, 0.07),
  ...bend(26, 66, 62, 0.05, 0.035)
]

/** Read a table of [metre, value] with an eased step between its rows. */
export function table(rows: readonly (readonly [number, number])[], s: number) {
  let i = 0
  while (i < rows.length - 2 && s > rows[i + 1]![0]) i++
  const [a, from] = rows[i]!
  const [b, to] = rows[i + 1]!
  return mix(from, to, smooth(a, b, s))
}

// How many metres of the slope on the right were cut away for the road, and how far the ground on the left stays level.
const cut = [
  [0, 2.6], [90, 1.6], [170, 1], [215, 3.2], [300, 4.4], [345, 1.2], [420, 0.7], [470, 2.8], [560, 1.5], [640, 4.6],
  [690, 1.6], [760, 1], [835, 3.4], [910, 1.4], [980, 1.1], [1060, 2.2], [1130, 0.8], [1290, 2.6]
] as const
const ledge = [
  [0, 4], [70, 3], [150, 7], [215, 3.4], [300, 2.2], [350, 6], [400, 9], [455, 3], [560, 5], [640, 2], [700, 4],
  [765, 9], [830, 3], [930, 7], [985, 3.5], [1060, 6], [1150, 9], [1290, 6]
] as const

/** A straight rise that starts softly, within `soft` metres on both sides of 0. */
const rise = (x: number, soft: number) => (x <= -soft ? 0 : x >= soft ? x : ((x + soft) * (x + soft)) / (4 * soft))

function profile(s: number, u: number) {
  const out = Math.abs(u)
  const edge = halfWidth + 0.35
  if (out <= edge) return -0.02 - 0.05 * smooth(halfWidth - 0.05, edge, out)
  const d = out - edge
  const lumps = waves(s * 0.42 + 9, u * 0.42, 3) * 0.3 * smooth(0.9, 4, d)
  const broad = waves(s * 0.055 + 31, u * 0.05, 2)
  if (u > 0) {
    const height = table(cut, s) * (1 + 0.5 * broad)
    const ditch = 0.17 * Math.exp(-(((d - 0.8) / 0.4) ** 2))
    // A fresh cut is steep. Where it is high, rock breaks through and the face steps in and out.
    const ribs = waves(s * 0.17, 3.7, 3) * 0.9 * smooth(1.5, 4, height)
    const face = rise(d - 1.6 + ribs, 0.7) * 1.05
    const bank = height * (1 - Math.exp(-face / Math.max(0.4, height)))
    return -0.07 - ditch + bank + 0.3 * rise(d - 2.4, 1.5) + lumps * (0.7 + 0.25 * height)
  }
  const level = table(ledge, s) * (1 + 0.35 * broad)
  const hump = 0.22 * smooth(0.6, 2, d) * (1 + broad)
  return -0.07 - 0.035 * d + hump - 0.68 * rise(d - level, 2) + lumps * (0.7 + 0.5 * smooth(0, 4, d - level))
}

// Beside the rider the tuck stands out against the sea. Behind, the road ahead shows more.
const side = [
  [0, 1.5], [230, 1.5], [280, -0.7], [345, -0.7], [400, 1.7], [580, 1.5], [620, -0.7], [700, -0.7], [745, 1.7],
  [1240, 1.6]
] as const
const lift = [[0, 1.08], [230, 1.08], [280, 0.86], [345, 0.86], [400, 1.2], [580, 1.1], [1240, 1.08]] as const

const height = (6.9 * Math.PI) / 180
const azimuth = (-32 * Math.PI) / 180

export const coast: Course = {
  id: "coast",
  title: "Cape Road",
  road: build(segments, 222),
  start: 66,
  finish: 1084,
  stop: 1176,
  profile,
  view: s => [table(side, s), table(lift, s)],
  evening: {
    sun: [Math.sin(azimuth) * Math.cos(height), Math.sin(height), -Math.cos(azimuth) * Math.cos(height)],
    sunlight: [11.3, 7.5, 4.1],
    zenith: [0.13, 0.2, 0.34],
    horizon: [0.5, 0.42, 0.4],
    glow: [1.42, 0.96, 0.58],
    ground: [0.3, 0.21, 0.12],
    clouds: 0.5,
    haze: 0.00013,
    hazeDepth: 420,
    hazeLevel: 0
  }
}
