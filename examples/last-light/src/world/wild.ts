import type { Course } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import { halfWidth, place, smooth } from "../road/road.ts"
import type { Vec } from "./mesh.ts"
import { noise, random } from "./noise.ts"
import { verge } from "./verge.ts"

/** A spot beside the road where something stands, with luck of its own to vary it. */
export interface Spot {
  readonly s: number
  readonly u: number
  readonly at: Vec
  /** How steeply the land falls or climbs across the road. */
  readonly steep: number
  readonly luck: () => number
}

/** Where trees, brush and stones stand. It follows from the course alone, so it is the same on every visit. */
export function wild(course: Course, ground: Ground) {
  const { road, profile } = course
  const { clear } = verge(course)

  /** Try spots within `reach` metres of the asphalt, more of them near it, and keep those that `fits` likes. */
  function scatter(
    seed: number,
    tries: number,
    [low, high]: readonly [number, number],
    gap: number,
    fits: (spot: Spot) => boolean
  ) {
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

  // Groves grow thicker up the hill. Beside the road on the hill's side a tree stands alone now and then.
  const trees = scatter(11, 900, [4.2, 46], 6, ({ s, u, at, steep, luck }) =>
    steep < 1.15 &&
    clear(s, u, 2.6) &&
    ((u > 0 && u < 12 && luck() < 0.3) ||
      noise(at[0] * 0.018 + 4, at[2] * 0.018) + 0.3 * smooth(12, 40, Math.abs(u)) > (u < 0 ? 0.19 : 0.05) + 0.5 * luck())
  )
  const brush = scatter(23, 4400, [1.6, 50], 1.5, ({ s, u, at, steep, luck }) =>
    steep < 1.6 &&
    clear(s, u, 1.1) &&
    noise(at[0] * 0.07, at[2] * 0.07 + 12) > (u < 0 ? 0 : -0.12) + 0.5 * luck() - 0.25
  )
  // Stones come down from steep faces, and lie in heaps.
  const stones = scatter(37, 4200, [0.6, 30], 0.45, ({ at, u, steep, luck }) =>
    noise(at[0] * 0.13 + 50, at[2] * 0.13) + 0.45 * steep + (u > 0 ? 0.08 : -0.12) > 0.05 + 0.5 * luck()
  )
  // Bedrock looks out of the hill where it is steep.
  const slabs = scatter(53, 700, [4.5, 30], 4, ({ s, at, u, steep, luck }) =>
    u > 0 && clear(s, u, 2.6) && noise(at[0] * 0.05 + 80, at[2] * 0.05) + 0.6 * steep > 0.45 + 0.5 * luck()
  )
  return { trees, brush, stones, slabs }
}
