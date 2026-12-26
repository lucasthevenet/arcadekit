import { clamp, mix } from "../road/road.ts"
import type { Rider } from "./contract.ts"
import type { Obstacle } from "./pilot.ts"
import { drift } from "./skate.ts"

/** Below `brush` nobody notices, and from `fall` on both go down. */
export const force = { brush: 0.9, fall: 4.7 }

/** Half of the room a rider takes, along the road and across it. A sliding board lies across. */
const reach = (r: Rider) => ({ along: mix(0.46, 0.27, r.slide), across: mix(0.24, 0.42, r.slide) })
/** A folded rider and one who slides go down more easily. */
export const frailty = (r: Rider) => 1 + 0.25 * r.tuck + 0.3 * r.slide + 0.5 * r.strain

/** Two riders who touch push each other away as equal weights. `hard` is how hard it was, or 0 without a touch. */
export function collide(a: Rider, b: Rider): { readonly a: Rider; readonly b: Rider; readonly hard: number } {
  const [mine, theirs] = [reach(a), reach(b)]
  const [ds, du] = [b.s - a.s, b.u - a.u]
  const along = mine.along + theirs.along - Math.abs(ds)
  const across = mine.across + theirs.across - Math.abs(du)
  const clear = along <= 0 || across <= 0
  if (clear || a.fallen || b.fallen || a.finished !== null || b.finished !== null) return { a, b, hard: 0 }

  const behind = along < across
  const way = (behind ? ds : du) < 0 ? -1 : 1
  const closing = Math.max(0, (behind ? a.v - b.v : a.vu - b.vu) * way)
  // Running into somebody's back shakes both riders, but it takes a lot to bring them down that way.
  const hard = closing * (behind ? 0.4 : 1) * 0.5 * (frailty(a) + frailty(b)) + 1.2 * Math.max(a.sway, b.sway)
  const kick = 0.59 * closing + (behind ? 0.2 : 0.35)
  const apart = (behind ? along : across) / 2
  const knock = hard > force.brush ? clamp(0.35 + hard / 8, 0, 1) : 0
  const aside = du < 0 ? -1 : 1

  const push = (r: Rider, sign: number): Rider => ({
    ...r,
    s: behind ? r.s + sign * way * Math.min(apart, 0.05) : r.s,
    u: behind ? r.u : r.u + sign * way * Math.min(apart, 0.05),
    v: Math.max(3, behind ? r.v + sign * way * kick : r.v),
    vu: behind ? r.vu : r.vu + sign * way * kick,
    sway: Math.max(r.sway, knock),
    pushed: knock > r.sway ? sign * aside : r.pushed
  })
  return { a: push(a, -1), b: push(b, 1), hard }
}

/** Half of the road that somebody who lies there takes, whichever way he lies, with the board that comes at him. */
const lying = { along: 0.9, across: 0.8 }
/** Somebody lies in the way, and the wheels do not get over him. */
export const trips = (r: Rider, other: Rider) =>
  other.fallen !== null && r.v - drift(other) > 2 &&
  Math.abs(other.s - r.s) < lying.along && Math.abs(other.u - r.u) < lying.across

/**
 * A rider as the others see him. Somebody who fell may lie across the road and a little beside the place that the rules
 * know, and while he still slides, whoever comes sees him as if he lay there already.
 */
export const body = (r: Rider): Obstacle =>
  ({ s: r.s, u: r.u, v: r.fallen ? 0 : r.v, half: r.fallen ? 2.4 : 0.9, long: 1, soft: !r.fallen })
