import { clamp, crown, halfWidth, place, type Road } from "../../road/road.ts"
import { parked } from "../car/garage.ts"
import { add, cross, dot, scale, sub, unit, type Vec } from "../mesh.ts"
import type { CarState } from "../scene.ts"

interface Hard {
  /** The same thing has the same number in every picture. Only parts of cars have numbers from 0 on. */
  readonly id: number
  /** How much of the pressure on it holds back whatever slides along it. */
  readonly grip: number
  /** Flesh, which gives way as well as what it meets. */
  readonly soft?: boolean
}
export interface Box extends Hard {
  readonly kind: "box"
  readonly at: Vec
  readonly axes: readonly [Vec, Vec, Vec]
  readonly half: Vec
  /** The way out of the side that throws a body up and over, such as the front of a low bonnet. */
  readonly over?: Vec
}
export interface Capsule extends Hard {
  readonly kind: "capsule"
  readonly from: Vec
  readonly to: Vec
  readonly radius: number
}
/** A thing of its own shape that stands for good: a trunk, a stone, or the rock of a wall. */
export interface Lump extends Hard {
  readonly kind: "lump"
  /** A ball that holds all of it. */
  readonly at: Vec
  readonly reach: number
  /** How high it goes. Infinite where nobody gets over it. */
  readonly top: number
  /** Write the way out of it at a place to `out`, and give how far out of it that place is. */
  readonly far: (x: number, y: number, z: number, out: Float64Array, to: number) => number
}
/** Something near a falling body that does not give way. */
export type Solid = Box | Capsule | Lump
/** What stands for good before it has got a number. */
export type Standing = Omit<Box, "id"> | Omit<Capsule, "id"> | Omit<Lump, "id">

/** The ball around something solid. */
export function around(solid: Standing): readonly [middle: Vec, radius: number] {
  switch (solid.kind) {
    case "box":
      return [solid.at, Math.hypot(...solid.half)]
    case "capsule":
      return [
        scale(add(solid.from, solid.to), 0.5),
        Math.hypot(...sub(solid.from, solid.to)) / 2 + solid.radius
      ]
    case "lump":
      return [solid.at, solid.reach]
    default:
      return solid satisfies never
  }
}

/** How high something goes on the side that looks to `out`, or infinite where nobody gets over it. */
export function topOf(solid: Solid, out: Vec): number {
  switch (solid.kind) {
    case "box":
      return solid.over && dot(out, solid.over) > 0.7 ? solid.at[1] + solid.half[1] : Infinity
    case "capsule":
      return Math.max(solid.from[1], solid.to[1]) + solid.radius
    case "lump":
      return solid.top
    default:
      return solid satisfies never
  }
}

const { max, min, sqrt } = Math
/** How steeply the top of a box falls away at its edges. */
const round = 0.45

/** Write the way out of something solid, as seen from a place, to `out`, and give how far out of it that place is. */
export function nearest(solid: Solid, x: number, y: number, z: number, out: Float64Array, to: number): number {
  if (solid.kind === "lump") return solid.far(x, y, z, out, to)
  if (solid.kind === "capsule") {
    const { from: a, to: b, radius } = solid
    const [lx, ly, lz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const t = max(0, min(1, ((x - a[0]) * lx + (y - a[1]) * ly + (z - a[2]) * lz) / (lx * lx + ly * ly + lz * lz || 1)))
    const [dx, dy, dz] = [x - a[0] - lx * t, y - a[1] - ly * t, z - a[2] - lz * t]
    const far = sqrt(dx * dx + dy * dy + dz * dz) || 1e-9
    out[to] = dx / far
    out[to + 1] = dy / far
    out[to + 2] = dz / far
    return far - radius
  }
  const { at: c, axes, half } = solid
  const [dx, dy, dz] = [x - c[0], y - c[1], z - c[2]]
  let [ox, oy, oz, square, side, least] = [0, 0, 0, 0, 0, Infinity]
  for (let i = 0; i < 3; i++) {
    const axis = axes[i]!
    const along = dx * axis[0] + dy * axis[1] + dz * axis[2]
    const over = along - max(-half[i]!, min(half[i]!, along))
    ox += axis[0] * over
    oy += axis[1] * over
    oz += axis[2] * over
    square += over * over
    const room = half[i]! - Math.abs(along)
    if (room < least) {
      least = room
      side = along < 0 ? -1 - i : 1 + i
    }
  }
  let far = -least
  if (square > 1e-12) {
    far = sqrt(square)
    out[to] = ox / far
    out[to + 1] = oy / far
    out[to + 2] = oz / far
  } else {
    const axis = axes[Math.abs(side) - 1]!
    for (let k = 0; k < 3; k++) out[to + k] = axis[k]! * Math.sign(side)
  }
  // The top of a car is round, so nobody stays lying on it.
  const top = axes[1]
  if (out[to]! * top[0] + out[to + 1]! * top[1] + out[to + 2]! * top[2] > 0.9) {
    const [right, back] = [axes[0], axes[2]]
    const a = (round * (dx * right[0] + dy * right[1] + dz * right[2])) / half[0]
    const b = (round * (dx * back[0] + dy * back[1] + dz * back[2])) / half[2]
    const k = 1 / sqrt(1 + a * a + b * b)
    for (let n = 0; n < 3; n++) out[to + n] = (top[n]! + right[n]! * a + back[n]! * b) * k
  }
  return far
}

/** Between where something was and where it is. */
export function between(then: Solid, now: Solid, share: number): Solid {
  if (then === now) return now
  const mid = (a: Vec, b: Vec) => add(scale(a, 1 - share), scale(b, share))
  if (then.kind === "box" && now.kind === "box") {
    const [x, y, z] = now.axes.map((axis, i) => mid(then.axes[i]!, axis)) as [Vec, Vec, Vec]
    return { ...now, at: mid(then.at, now.at), axes: [x, y, z] }
  }
  if (then.kind === "capsule" && now.kind === "capsule") {
    return { ...now, from: mid(then.from, now.from), to: mid(then.to, now.to) }
  }
  return now
}

/** How far a point `p` of something solid, given by where it is now, has moved since then. */
export function moved(then: Solid, now: Solid, p: Vec): Vec {
  if (then === now) return [0, 0, 0]
  if (then.kind === "box" && now.kind === "box") {
    const from = sub(p, now.at)
    return now.axes.reduce(
      (sum, axis, i) => add(sum, scale(sub(axis, then.axes[i]!), dot(from, axis))),
      sub(now.at, then.at)
    )
  }
  if (then.kind !== "capsule" || now.kind !== "capsule") return [0, 0, 0]
  const line = sub(now.to, now.from)
  const share = clamp(dot(sub(p, now.from), line) / (dot(line, line) || 1), 0, 1)
  return add(scale(sub(now.from, then.from), 1 - share), scale(sub(now.to, then.to), share))
}

/** A box in the frame of a car, from its low corner to its high one. */
type Part = readonly [low: Vec, high: Vec]
/** The boxes reach below the road, so that nobody is ever washed under a car or pressed into the asphalt. */
const deep = -1
const bumpers: Part = [[-0.92, deep, -2.39], [0.92, 0.65, 2.39]]
/**
 * The bumpers, the body and the cabin, whose windscreen leans: its lower half stands further forward.
 * The pickup carries hay.
 */
export const outlines: Readonly<Record<"wagon" | "pickup" | "van", readonly Part[]>> = {
  wagon: [
    bumpers, [[-0.885, deep, -2.24], [0.885, 0.945, 2.26]],
    [[-0.71, 0.9, -0.55], [0.71, 1.44, 2.06]], [[-0.71, 0.9, -0.76], [0.71, 1.24, 0]]
  ],
  pickup: [
    bumpers, [[-0.885, deep, -2.2], [0.885, 1.07, 2.29]],
    [[-0.73, 1, -0.53], [0.73, 1.66, 0.58]], [[-0.73, 1, -0.74], [0.73, 1.32, 0]],
    [[-0.47, 1, 0.5], [0.5, 1.36, 1.32]]
  ],
  van: [
    bumpers, [[-0.88, deep, -2.18], [0.88, 1.09, 2.2]],
    [[-0.79, 1, -1.83], [0.79, 1.98, 2.17]], [[-0.79, 1, -1.98], [0.79, 1.32, 0]]
  ]
}

/** What a body can run into: whatever stands `beside` the road near it, and the cars where they are drawn. */
export const solidsOf = (road: Road, cars: readonly CarState[], beside: readonly Solid[]): readonly Solid[] =>
  [...cars.flatMap(car => boxesOf(road, car)), ...beside]
function boxesOf(road: Road, { id, s, u, direction, paint, brake }: CarState): readonly Box[] {
  const under = (z: number): Vec => place(road, s + direction * z, u, crown(u))
  const [nose, tail] = [under(1.35), under(-1.35)]
  const ahead = unit(sub(nose, tail))
  const slope = (-2 * 0.035 * u * direction) / halfWidth ** 2
  const { heading } = road.at(s)
  const side = unit([Math.cos(heading) * direction, slope, Math.sin(heading) * direction])
  const up = unit(cross(side, ahead))
  const right = cross(ahead, up)
  // A car that brakes bows, around a point a little over the road.
  const nod = clamp(brake * 0.0058, -0.03, 0.055)
  const [forward, high] = [unit(sub(ahead, scale(up, nod))), unit(add(up, scale(ahead, nod)))]
  const middle = add(scale(add(nose, tail), 0.5), scale(sub(up, high), 0.35))
  const { model } = parked(paint)
  const kind = model === "woody" ? "wagon" : model
  return outlines[kind].map(([low, top], part): Box => {
    const [x, y, z] = scale(add(low, top), 0.5)
    return {
      kind: "box",
      id: id * 8 + part,
      grip: 0.12,
      ...(kind !== "van" && { over: forward }),
      axes: [right, high, scale(forward, -1)],
      half: scale(sub(top, low), 0.5),
      at: add(middle, add(add(scale(right, x), scale(high, y)), scale(forward, -z)))
    }
  })
}
