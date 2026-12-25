import { fbm } from "../world/noise.ts"
import type { Course } from "./courses.ts"
import { build, clamp, halfWidth, mix, smooth, type Segment } from "./road.ts"

/** A bend eases in, holds its radius and eases out again. Positive radii turn right. */
const bend = (ease: number, radius: number, hold: number, enter: number, leave: number): readonly Segment[] => [
  [ease, 1 / radius, enter],
  [hold, 1 / radius, leave]
]
const straight = (ease: number, length: number, grade: number): readonly Segment[] => [
  [ease, 0, grade],
  [length, 0, grade]
]

const segments: readonly Segment[] = [
  ...straight(30, 40, 0.17),
  ...bend(18, 48, 46, 0.16, 0.15),
  ...straight(22, 52, 0.21),
  ...bend(26, -76, 44, 0.19, 0.16),
  ...straight(24, 104, 0.225),
  ...bend(20, -37, 42, 0.17, 0.13),
  ...straight(22, 36, 0.21),
  ...bend(20, 39, 74, 0.16, 0.125),
  ...straight(24, 46, 0.22),
  ...bend(22, -60, 42, 0.18, 0.155),
  ...straight(20, 30, 0.18),
  ...bend(18, -68, 18, 0.17, 0.165),
  ...straight(24, 84, 0.21),
  ...bend(22, 72, 10, 0.19, 0.185),
  ...straight(24, 130, 0.17),
  ...straight(24, 140, 0.22)
]

/** Read a table of [metre, value] with an eased step between its rows. */
export function table(rows: readonly (readonly [number, number])[], s: number) {
  let i = 0
  while (i < rows.length - 2 && s > rows[i + 1]![0]) i++
  const [a, from] = rows[i]!
  const [b, to] = rows[i + 1]!
  return mix(from, to, smooth(a, b, s))
}

// How high the hill on the right stands, and how far the ground on the left stays level before it drops to the sea.
const hill = [[0, 1], [160, 1], [230, 0.6], [300, 0.16], [400, 0.08], [470, 0.12], [540, 1], [640, 1], [740, 0.5], [860, 0.55], [980, 0.3], [1100, 0.1], [1240, 0.05]] as const
const ledge = [[0, 0], [265, 0], [300, 1], [385, 1], [415, 0], [840, 0], [890, 0.8], [1040, 0.7], [1240, 0.45]] as const

function profile(s: number, u: number) {
  const edge = halfWidth + 0.35
  if (Math.abs(u) <= edge) return -0.02 - 0.05 * smooth(halfWidth - 0.05, edge, Math.abs(u))
  const d = Math.abs(u) - edge
  if (u > 0) {
    const broad = fbm(s * 0.07 + 3, u * 0.09)
    const rough = fbm(s * 0.31, u * 0.35 + 40, 4)
    const height = table(hill, s)
    const ditch = -0.16 * Math.exp(-(((d - 0.55) / 0.35) ** 2))
    const bank = (0.8 + 0.5 * broad) * height * Math.max(0, d - 0.9) ** 1.12 * (1 - 0.45 * smooth(6, 24, d))
    return -0.05 + ditch + bank + rough * 0.55 * smooth(0.8, 3.5, d) * (0.4 + 0.6 * height) + broad * 2.4 * smooth(3, 14, d) * height
  }
  const broad = fbm(s * 0.05 + 90, u * 0.07)
  const rough = fbm(s * 0.35 + 7, u * 0.4, 4)
  const level = table(ledge, s)
  const brink = mix(1.3, 24, level)
  return -0.05 - 0.05 * d * smooth(0, 1.2, d) * (1 - 0.5 * level) - 0.86 * Math.max(0, d - brink) * (1 + 0.25 * broad) +
    rough * 0.45 * smooth(1.5, 5, d) + broad * 0.8 * level * smooth(2, 8, d)
}

// Beside the rider the tuck stands out against the sea. Behind, the road ahead shows more.
const side = [[0, 1.9], [200, 1.9], [250, 1.7], [300, -0.7], [400, -0.7], [450, 1.9], [860, 1.9], [900, -0.7], [950, -0.7], [990, 1.9], [1240, 1.9]] as const
const lift = [[0, 1.08], [200, 1.08], [250, 0.72], [300, 1.08], [400, 1.08], [450, 1.3], [600, 1.14], [1240, 1.08]] as const

const height = clamp((6.9 * Math.PI) / 180, 0, 1)
const azimuth = (-32 * Math.PI) / 180

export const coast: Course = {
  id: "coast",
  title: "Cape Road",
  road: build(segments, 258),
  start: 66,
  finish: 1090,
  stop: 1180,
  profile,
  view: s => [table(side, s), table(lift, s)],
  evening: {
    sun: [Math.sin(azimuth) * Math.cos(height), Math.sin(height), -Math.cos(azimuth) * Math.cos(height)],
    sunlight: [12.4, 6.6, 2.45],
    zenith: [0.13, 0.2, 0.34],
    horizon: [0.5, 0.42, 0.4],
    glow: [1.5, 0.82, 0.38],
    ground: [0.3, 0.21, 0.12],
    clouds: 0.5,
    haze: 0.00016,
    hazeDepth: 420,
    hazeLevel: 0
  }
}
