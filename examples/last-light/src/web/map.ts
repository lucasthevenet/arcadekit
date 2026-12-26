import { grips } from "../ride/skate.ts"
import type { Course } from "../road/courses.ts"
import { halfWidth, place, type Road } from "../road/road.ts"

interface Bend {
  readonly from: number
  readonly to: number
  readonly curvature: number
}

const known = new WeakMap<Road, readonly Bend[]>()

/** Every stretch that turns tighter than 90 metres, with the curvature at its tightest. */
export function bends(road: Road) {
  const old = known.get(road)
  if (old) return old
  const found: Bend[] = []
  for (let s = 0; s < road.length; s += 2) {
    const k = Math.abs(road.curvature(s))
    if (k < 1 / 90) continue
    const last = found.at(-1)
    if (last?.to === s) found[found.length - 1] = { ...last, to: s + 2, curvature: Math.max(last.curvature, k) }
    else found.push({ from: s, to: s + 2, curvature: k })
  }
  known.set(road, found)
  return found
}

/** Whether wheels hold a bend at this speed: only when they slide, or not even then. */
export type Alarm = "none" | "slide" | "lost"
export function alarm({ curvature }: Bend, v: number): Alarm {
  const pull = v * v * curvature
  return pull > grips.sliding ? "lost" : pull > grips.upright ? "slide" : "none"
}

type Spot = readonly [x: number, y: number]
type Frame = (s: number, u: number) => Spot
const line = (spots: readonly Spot[]) => "M" + spots.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")

/** Look down on the road so that the point at `s` is in the middle and `heading` points up. */
function above(road: Road, s: number, heading: number): Frame {
  const [x0, , z0] = place(road, s, 0)
  const [c, n] = [Math.cos(heading), Math.sin(heading)]
  return (at, u) => {
    const [x, , z] = place(road, at, u)
    return [(x - x0) * c + (z - z0) * n, (z - z0) * c - (x - x0) * n]
  }
}

function path(frame: Frame, from: number, to: number, step: number) {
  const spots = [frame(from, 0)]
  // Corners at fixed metres of road stay where they are while the rider moves.
  for (let s = Math.floor(from / step + 1) * step; s < to; s += step) spots.push(frame(s, 0))
  return line([...spots, frame(to, 0)])
}

export const reach = { ahead: 210, behind: 34 }

/** Where the road ahead goes on the whole. With only its next metres up, the bends after them would leave the strip. */
const onward = (road: Road, s: number) =>
  [0, 30, 60, 90, 120].reduce((sum, ahead) => sum + road.at(Math.min(road.length, s + ahead)).heading, 0) / 5

/** The road around the rider, in metres, with the rider at 0, 0 and the way ahead up. */
export function strip({ road, finish }: Course, s: number, v: number) {
  const frame = above(road, s, onward(road, s))
  const [from, to] = [Math.max(0, s - reach.behind), Math.min(road.length, s + reach.ahead)]
  return {
    road: path(frame, from, to, 6),
    alarms: bends(road).flatMap(bend => {
      const level = alarm(bend, v)
      if (level === "none" || bend.to < s || bend.from > to) return []
      return [{ key: String(bend.from), level, path: path(frame, Math.max(from, bend.from), Math.min(to, bend.to), 6) }]
    }),
    finish: finish > from && finish < to ? line([frame(finish, -3 * halfWidth), frame(finish, 3 * halfWidth)]) : null,
    /** Sideways places are drawn wider than they are, or nobody could tell the lanes apart. */
    spot: (at: number, u: number) => (at > from && at < to ? frame(at, 2.4 * u) : null)
  }
}

/** The whole road from the start at the top to the finish below, in a box of 100 by `height`. */
export function chart({ road, start, finish }: Course) {
  const a = road.at(start)
  const b = road.at(finish)
  const frame = above(road, start, Math.atan2(b.x - a.x, a.z - b.z) + Math.PI)
  const spots: Spot[] = []
  for (let s = start; s <= finish; s += 8) spots.push(frame(s, 0))
  const xs = spots.map(([x]) => x)
  const ys = spots.map(([, y]) => y)
  const [left, top] = [Math.min(...xs), Math.min(...ys)]
  const [width, height] = [Math.max(...xs) - left, Math.max(...ys) - top]
  const scale = 100 / Math.max(width, height)
  const fit = ([x, y]: Spot): Spot => [(x - left) * scale, (y - top) * scale]
  return {
    box: [width * scale, height * scale] as const,
    road: line(spots.map(fit)),
    spot: (s: number, u: number) => fit(frame(s, u))
  }
}
