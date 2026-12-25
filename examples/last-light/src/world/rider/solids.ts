import { clamp, crown, halfWidth, place, smooth, type Road } from "../../road/road.ts"
import { parked } from "../car/garage.ts"
import { add, cross, dot, scale, sub, unit, type Vec } from "../mesh.ts"
import type { CarState } from "../scene.ts"
import type { Site } from "../themes.ts"

interface Hard {
  /** The same thing has the same number in every picture. */
  readonly id: number
  /** How much of the pressure on it holds back whatever slides along it. */
  readonly grip: number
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
/** Something near a falling body that does not give way. */
export type Solid = Box | Capsule

/** Between where something was and where it is. */
export function between(then: Solid, now: Solid, share: number): Solid {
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
  if (then.kind === "box" && now.kind === "box") {
    const from = sub(p, now.at)
    return now.axes.reduce(
      (sum, axis, i) => add(sum, scale(sub(axis, then.axes[i]!), dot(from, axis))),
      sub(now.at, then.at)
    )
  }
  return then.kind === "capsule" && now.kind === "capsule" ? sub(now.from, then.from) : [0, 0, 0]
}

/** A box in the frame of a car, from its low corner to its high one. */
type Part = readonly [low: Vec, high: Vec]
/** The boxes reach below the road, so that nobody is ever washed under a car or pressed into the asphalt. */
const deep = -1
const bumpers: Part = [[-0.92, deep, -2.39], [0.92, 0.65, 2.39]]
export const outlines: Readonly<Record<"wagon" | "pickup" | "van", readonly Part[]>> = {
  wagon: [bumpers, [[-0.885, deep, -2.24], [0.885, 0.945, 2.26]], [[-0.71, 0.9, -0.6], [0.71, 1.44, 2.06]]],
  pickup: [bumpers, [[-0.885, deep, -2.2], [0.885, 1.07, 2.29]], [[-0.73, 1, -0.56], [0.73, 1.66, 0.58]]],
  van: [bumpers, [[-0.88, deep, -2.18], [0.88, 1.09, 2.2]], [[-0.79, 1, -1.86], [0.79, 1.98, 2.17]]]
}

/** Guard rails and poles, where roadside.ts puts them up. They stand for good, so their numbers are below 0. */
export function standing({ course: { road }, verge: { rails, poles } }: Omit<Site, "ground">): readonly Solid[] {
  const long = 3
  const boxes = rails.flatMap(({ stretch: [start, end], side }) => {
    /** The top of the rail in its middle. Its ends turn away from the road and go down into the ground. */
    const top = (s: number): Vec => {
      const gone = 1 - smooth(0, 5, Math.min(s - start, end - s))
      return place(road, s, side * (halfWidth + 1.01 + 0.7 * gone), 0.755 - 0.62 * gone)
    }
    return Array.from({ length: Math.ceil((end - start) / long) }, (_, i) => {
      const [a, b] = [top(start + i * long), top(Math.min(end, start + (i + 1) * long))]
      const back = unit(sub(a, b))
      const out = unit(cross([0, 1, 0], back))
      const high = cross(back, out)
      return { back, out, high, at: add(scale(add(a, b), 0.5), scale(high, -0.5)), long: Math.hypot(...sub(a, b)) / 2 + 0.02 }
    })
  })
  return [
    // Nobody slides through below a rail, so it reaches into the ground.
    ...boxes.map(({ at, out, high, back, long }, i): Box =>
      ({ kind: "box", id: -1 - i, grip: 0.12, at, axes: [out, high, back], half: [0.08, 0.5, long] })),
    ...poles.map(({ s, u }, i): Capsule => {
      const foot = place(road, s, u, -3)
      return { kind: "capsule", id: -1 - boxes.length - i, grip: 0.3, from: foot, to: add(foot, [0, 13, 0]), radius: 0.165 }
    })
  ]
}
/** What a body can run into: whatever stands beside the road, and the cars where they are drawn. */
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
      id: id * 4 + part,
      grip: 0.12,
      ...(kind !== "van" && { over: forward }),
      axes: [right, high, scale(forward, -1)],
      half: scale(sub(top, low), 0.5),
      at: add(middle, add(add(scale(right, x), scale(high, y)), scale(forward, -z)))
    }
  })
}
