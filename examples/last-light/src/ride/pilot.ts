import { clamp, mix, smooth, type Road } from "../road/road.ts"
import type { Rider } from "./contract.ts"
import { brink, grips, steerFor, tapTicks, type Hands } from "./skate.ts"

/** Something to stay clear of. `half` is the room it needs to either side, a rider's own body included. */
export interface Obstacle {
  readonly s: number
  readonly u: number
  /** Metres per second along the road, negative when it comes the other way. */
  readonly v: number
  readonly half: number
  readonly long: number
  /** Something to follow rather than to dodge at any price: the other rider. */
  readonly soft?: boolean
}

export interface Plan {
  /** 0 rides carefully and slides early, 1 folds up as often as it can and trusts the wheels. */
  readonly effort: number
  /** Where it rides when nothing asks for another line, in metres right of the middle. */
  readonly lane: number
  readonly obstacles: readonly Obstacle[]
}

/** How far ahead an obstacle matters, in seconds. */
const horizon = 4.2
const rim = brink - 0.55
const lanes = Array.from({ length: 25 }, (_, i) => -3 + i * 0.25)

/** Wide before a bend, close to its inside in the middle. */
function line(road: Road, r: Rider, lane: number) {
  const here = road.curvature(r.s + r.v * 0.3)
  let next = 0
  for (const seconds of [0.9, 1.3, 1.7, 2.1]) {
    const bend = road.curvature(r.s + r.v * seconds)
    if (Math.abs(bend) > Math.abs(next)) next = bend
  }
  const inside = smooth(0.003, 0.014, Math.abs(here))
  return clamp(lane + 85 * here - 60 * next * (1 - inside), -1.9, 2.7)
}

/**
 * The free lane that costs the least. `blocked` is how soon something stands in the way of even that one, and `late`
 * tells that what is straight ahead comes sooner than the board can leave its path.
 */
function way(r: Rider, wanted: number, obstacles: readonly Obstacle[]) {
  const near = obstacles.flatMap(o => {
    const gap = o.s - r.s
    const closing = r.v - o.v
    if (gap < -o.long - 0.6 || gap > 110) return []
    const soon = gap <= o.long ? 0 : closing > 0.3 ? (gap - o.long) / closing : Infinity
    return soon < horizon ? [{ ...o, soon }] : []
  })
  let best = { u: wanted, cost: Infinity, blocked: Infinity }
  for (const u of [wanted, ...lanes]) {
    let cost = Math.abs(u - wanted) + 0.25 * Math.abs(u - r.u)
    let blocked = Infinity
    for (const o of near) {
      const room = Math.abs(u - o.u) - o.half
      if (room < 0) {
        cost += (6 - 2 * room) * (1.3 - o.soon / horizon) * (o.soft ? 0.8 : 4)
        blocked = Math.min(blocked, o.soft ? o.soon + 0.7 : o.soon)
      } else cost += 0.5 * (1 - smooth(0, 0.5, room))
      // It must not be in the way on the way there either.
      const aside = Math.abs(r.u - o.u)
      if ((u - o.u) * (r.u - o.u) < 0 && !o.soft && o.soon < 0.4 + (aside + o.half) / 2.6) cost += 30
    }
    if (cost < best.cost) best = { u, cost, blocked }
  }
  const late = near.some(o => {
    if (o.soft) return false
    const side = best.u < o.u ? -1 : 1
    const out = o.half - (r.u - o.u) * side
    return out > 0 && Math.abs(r.u - o.u) < o.half && o.soon < 0.45 + out / 2.4
  })
  return { ...best, late }
}

/** The hands of someone who knows the road. It looks ahead, picks a line and brakes with the board before a bend. */
export function pilot(road: Road, r: Rider, plan: Plan): Hands {
  const active = r.held > 0
  const square = r.v * r.v
  const trust = mix(0.6, 0.95, plan.effort)
  const top = mix(18, 32, plan.effort)
  // How much faster than allowed it is somewhere ahead, in (m/s)², once braking until there is taken off.
  let excess = -Infinity
  let worst = 0
  let carried = 0
  for (let ahead = 0; ahead <= 64; ahead += 4) {
    const bend = road.curvature(r.s + ahead)
    const tight = Math.abs(bend)
    const allowed = (grips.sliding * (trust - 0.1)) / Math.max(tight, 1e-4)
    const over = square - allowed - 2 * 6.5 * Math.max(0, ahead - r.v * 0.25)
    if (over > excess) {
      excess = over
      worst = bend
    }
    if (ahead < r.v * 0.4 && square * tight > Math.abs(carried)) carried = square * bend
  }
  const target = way(r, line(road, r, plan.lane), plan.obstacles)
  const stuck = target.late || target.blocked < 1.3
  const carving = Math.abs(carried) > grips.upright * (active ? mix(0.3, 0.86, plan.effort) : trust)
  const slide = carving || excess > (active ? -25 : 0) || stuck || (active && r.held < tapTicks)
  const bend = carving ? carried : worst

  const view = r.v * mix(1.15, 0.6, plan.effort)
  const soon = Math.max(...[0, 0.33, 0.66, 1].map(share => square * Math.abs(road.curvature(r.s + view * share))))
  const folded = r.tuck > 0.5
  const tuck = soon < (folded ? 5 : 4.4) && target.blocked === Infinity && r.v < top + (folded ? 0.6 : -1.2) ? 1 : 0

  // Stay off the rim even while a bend carries the board outwards.
  const u = clamp(target.u, -rim, rim)
  const wish = clamp(4.2 * (u - r.u) - 3.1 * r.vu, -6, 6)
  return { steer: steerFor(road, r, wish), tuck, slide, side: active ? r.side : bend < 0 ? -1 : 1 }
}
