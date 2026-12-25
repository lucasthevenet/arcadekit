import type { Course } from "../road/courses.ts"
import { halfWidth, place } from "../road/road.ts"
import type { Vec } from "./mesh.ts"
import { random } from "./noise.ts"
import type { Copy, Crowd, Detail, Reach } from "./solid.ts"
import type { Site } from "./themes.ts"

/** A spot beside the road where something stands, with luck of its own to vary it. */
export interface Spot {
  readonly s: number
  readonly u: number
  readonly at: Vec
  /** How steeply the land falls or climbs across the road. */
  readonly steep: number
  readonly luck: () => number
}

/**
 * Try spots `low` to `high` metres beside the asphalt, more of them near it, and keep those that `fits` likes and that
 * lie `gap` metres apart. They follow from the seed alone, so they are the same on every visit.
 */
export function scatter(
  { course: { road, profile }, ground }: Site,
  seed: number,
  tries: number,
  [low, high]: readonly [low: number, high: number],
  gap: number,
  fits: (spot: Spot) => boolean
): readonly Spot[] {
  const luck = random(seed)
  const kept: Spot[] = []
  for (let i = 0; i < tries; i++) {
    const s = luck() * (road.length - 2)
    const out = low + (high - low) * luck() ** 1.6
    const u = (luck() < 0.5 ? -1 : 1) * (halfWidth + out)
    if (1 - road.curvature(s) * u < 0.35) continue
    const [x, , z] = place(road, s, u)
    if (kept.some(({ at }) => (at[0] - x) ** 2 + (at[2] - z) ** 2 < gap * gap)) continue
    if (out > 14 && Math.abs(ground.near(x, z).u) < halfWidth + low) continue
    const steep = Math.abs(profile(s, u + 0.8) - profile(s, u - 0.8)) / 1.6
    const spot: Spot = { s, u, at: [x, 0, z], steep, luck }
    if (fits(spot)) kept.push({ ...spot, at: [x, ground.height(x, z), z] })
  }
  return kept
}

/**
 * Try one spot in every square of `side` metres, `low` to `high` metres beside the asphalt, and keep those that `fits`
 * likes. This is how thousands of small things find their places: far from the road as thickly as beside it.
 */
export function sow(
  { course: { road }, ground }: Site,
  seed: number,
  side: number,
  [low, high]: readonly [low: number, high: number],
  fits: (spot: Spot) => boolean
): readonly Spot[] {
  const luck = random(seed)
  const kept: Spot[] = []
  for (let row = 0; row + side < road.length; row += side) {
    for (const way of [-1, 1]) {
      for (let out = low; out < high; out += side) {
        const s = row + side * (0.1 + 0.8 * luck())
        const u = way * (halfWidth + out + side * (0.1 + 0.8 * luck()))
        const curvature = road.curvature(s)
        // Inside a bend the squares grow narrow, and past its centre another stretch of road is nearer.
        if (luck() > 1 - curvature * u) continue
        const [x, , z] = place(road, s, u)
        if (out > 14 && Math.abs(ground.near(x, z).u) < Math.abs(u) - side) continue
        const { heading } = road.at(s)
        const y = ground.height(x, z)
        const steep = Math.abs(ground.height(x + Math.cos(heading), z + Math.sin(heading)) - y)
        const spot: Spot = { s, u, at: [x, y, z], steep, luck }
        if (fits(spot)) kept.push(spot)
      }
    }
  }
  return kept
}

/** Stand a mesh on a spot, turned to `heading`, no two alike in height and shade. `sink` metres go into the ground. */
export function stand({ at, luck }: Spot, heading: number, size: number, sink = 0): Copy {
  const [c, s] = [Math.cos(heading) * size, Math.sin(heading) * size]
  const shade = 0.85 + 0.3 * luck()
  return {
    at: [at[0], at[1] - sink, at[2]],
    x: [c, 0, s],
    y: [0, size * (0.92 + 0.16 * luck()), 0],
    z: [-s, 0, c],
    tint: [shade, shade * (0.97 + 0.06 * luck()), shade]
  }
}

/** Share the spots out among a few different meshes of one kind. */
export const crowds = (
  label: string,
  details: readonly Detail[],
  spots: readonly Spot[],
  options: { readonly reach: Reach; readonly leafy?: boolean },
  copy: (spot: Spot) => Copy
): readonly Crowd[] =>
  details.map((detail, i) => ({
    label: `${label} ${i}`,
    detail,
    copies: spots.filter((_, k) => k % details.length === i).map(copy),
    ...options
  }))

/** The heading of a thing whose +X points where the wind blows. */
export const downwind = ({ evening: { wind } }: Course) => Math.atan2(wind[1], wind[0])
