import type { Course } from "./courses.ts"
import { crown, halfWidth } from "./road.ts"

/** Where a point lies as seen from the road: metres along it, metres to the right of it. */
export interface Near {
  readonly s: number
  readonly u: number
}

/** The land around a course, asked by world position. */
export interface Ground {
  readonly near: (x: number, z: number) => Near
  readonly height: (x: number, z: number) => number
}

/** The road's own profile says how the land falls away from it. Where two stretches of road meet, the nearer one wins softly. */
export function ground({ road, profile }: Course): Ground {
  const step = 4
  const points = Array.from({ length: Math.floor(road.length / step) + 1 }, (_, i) => road.at(i * step))

  /** Every stretch of road that is closer than its neighbours, nearest first. */
  function stretches(x: number, z: number) {
    const found: (Near & { readonly distance: number; readonly y: number })[] = []
    const away = (i: number) => (points[i]!.x - x) ** 2 + (points[i]!.z - z) ** 2
    let [before, here] = [Infinity, away(0)]
    for (let i = 0; i < points.length; i++) {
      const after = i + 1 < points.length ? away(i + 1) : Infinity
      if (here < before && here <= after) {
        const p = points[i]!
        const [ahead, right] = [Math.sin(p.heading), Math.cos(p.heading)]
        const along = (x - p.x) * ahead - (z - p.z) * right
        const u = (x - p.x) * right + (z - p.z) * ahead
        const s = i * step + Math.max(-step, Math.min(step, along / Math.max(0.3, 1 - p.curvature * u)))
        const q = road.at(s)
        const exact = (x - q.x) * Math.cos(q.heading) + (z - q.z) * Math.sin(q.heading)
        found.push({ s, u: Math.sign(exact || 1) * Math.hypot(x - q.x, z - q.z), distance: Math.sqrt(here), y: q.y })
      }
      ;[before, here] = [here, after]
    }
    return found.sort((a, b) => a.distance - b.distance)
  }

  return {
    near: (x, z) => stretches(x, z)[0]!,
    height(x, z) {
      const found = stretches(x, z).slice(0, 3)
      let [sum, weight] = [0, 0]
      for (const { s, u, y } of found) {
        const w = 1 / Math.max(0.5, Math.abs(u)) ** 6
        sum += w * (y + (Math.abs(u) < halfWidth ? crown(u) : profile(s, u)))
        weight += w
      }
      return sum / weight
    }
  }
}
