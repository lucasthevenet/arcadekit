import type { Course } from "../../road/courses.ts"
import { halfWidth, place, smooth } from "../../road/road.ts"
import { boardAt } from "../loose/works.ts"
import { add, cross, scale, sub, unit, type Vec } from "../mesh.ts"
import type { SceneState } from "../scene.ts"
import type { Crowd } from "../solid.ts"
import type { Shape } from "../terrain.ts"
import type { Site } from "../themes.ts"
import { fenceStep } from "../verge.ts"
import { cliff } from "./cliff.ts"
import { lumpsOf } from "./hull.ts"
import { around, type Solid, type Standing } from "./solids.ts"

/** Whatever stands for good near some places. It gets numbers below 0. */
export type Beside = (...places: readonly Vec[]) => readonly Solid[]

/** The things are kept in squares of so many metres, and count as near when they are this close to a square. */
const square = 8
const close = 3.5
const keyOf = (i: number, j: number) => i * 0x100000 + j

/** What people have put up, where roadside.ts draws it. What gives way is in markers.ts. */
function built({ course: { road }, ground, verge }: Site): readonly Standing[] {
  const long = 3
  const boxes = verge.rails.flatMap(({ stretch: [start, end], side }) => {
    /** The top of the rail in its middle. Its ends turn away from the road and go down into the ground. */
    const top = (s: number): Vec => {
      const gone = 1 - smooth(0, 5, Math.min(s - start, end - s))
      return place(road, s, side * (halfWidth + 1.01 + 0.7 * gone), 0.755 - 0.62 * gone)
    }
    return Array.from({ length: Math.ceil((end - start) / long) }, (_, i): Standing => {
      const [a, b] = [top(start + i * long), top(Math.min(end, start + (i + 1) * long))]
      const back = unit(sub(a, b))
      const out = unit(cross([0, 1, 0], back))
      const high = cross(back, out)
      const half: Vec = [0.08, 0.5, Math.hypot(...sub(a, b)) / 2 + 0.02]
      // Nobody slides through below a rail, so it reaches into the ground.
      const at = add(scale(add(a, b), 0.5), scale(high, -half[1]))
      return { kind: "box", grip: 0.12, at, axes: [out, high, back], half }
    })
  })
  const foot = (s: number, u: number): Vec => {
    const [x, , z] = place(road, s, u)
    return [x, ground.height(x, z), z]
  }
  const post = (s: number, u: number, radius: number, high: number): Standing => {
    const at = foot(s, u)
    return { kind: "capsule", grip: 0.3, from: add(at, [0, -0.5, 0]), to: add(at, [0, high, 0]), radius }
  }
  const { signs, poles, fences, gate, pennants } = verge
  return [
    ...boxes,
    ...poles.map(({ s, u }) => post(s, u, 0.165, 4)),
    ...signs.map(({ s, u, kind }) => post(s, u, 0.055, kind === "chevron" ? 1.6 : 2.4)),
    ...signs.filter(({ kind }) => kind === "chevron").map(({ s, u, turn }): Standing => {
      // The board hangs at the height of a chest, in the bends where people leave the road.
      const angle = road.at(s).heading + turn
      const [c, k] = [Math.cos(angle), Math.sin(angle)]
      const back: Vec = [-k, 0, c]
      const at = add(foot(s, u), add([0, 1.35, 0], scale(back, 0.055)))
      return { kind: "box", grip: 0.2, at, axes: [[c, 0, k], [0, 1, 0], back], half: [0.3, 0.38, 0.015] }
    }),
    ...fences.flatMap(({ stretch: [start, end], u }) =>
      Array.from({ length: Math.floor((end - start) / fenceStep) + 1 }, (_, i) => post(start + i * fenceStep, u, 0.06, 1.2))
    ),
    ...pennants.map(({ s, u }) => post(s, u, 0.03, 3)),
    ...[-1, 1].map(side => post(gate.s, side * gate.u, 0.2, 4))
  ]
}

/** What stands beside a road and stops whoever falls against it, plants, stones and rock among them. */
export function beside(site: Site, growth: readonly Crowd[], rocks: readonly Shape[]): Beside {
  const things = [...built(site), ...growth.flatMap(crowd => lumpsOf(crowd, site.ground))]
  const squares = new Map<number, Solid[]>()
  things.forEach((thing, i) => {
    const solid: Solid = { ...thing, id: -1 - i }
    const [[x, , z], radius] = around(solid)
    const [left, right, far, near] = [x - radius - close, x + radius + close, z - radius - close, z + radius + close]
      .map(n => Math.floor(n / square)) as [number, number, number, number]
    for (let i = left; i <= right; i++) {
      for (let j = far; j <= near; j++) {
        const list = squares.get(keyOf(i, j))
        if (list) list.push(solid)
        else squares.set(keyOf(i, j), [solid])
      }
    }
  })
  const rock = cliff(site, rocks)
  return (...places) => {
    const found = new Set<Solid>()
    places.forEach((at, i) => {
      for (const solid of squares.get(keyOf(Math.floor(at[0] / square), Math.floor(at[2] / square))) ?? []) found.add(solid)
      // Two places that lie together share one piece of the rock.
      if (places.slice(0, i).some(other => Math.hypot(at[0] - other[0], at[2] - other[2]) < 2)) return
      for (const piece of rock(at)) found.add({ ...piece, id: -1 - things.length - i })
    })
    return [...found]
  }
}

/** Smaller stones and the cones are light enough to give way. */
const heavy = 0.125

/** What an event has put on the road and beside it: the stones that came down, and the boards of the roadworks. */
export function laid(course: Course, { props, works }: Pick<SceneState, "props" | "works">): readonly Solid[] {
  const stones = props.filter(({ kind, size }) => kind === "stone" && size > heavy).map(({ id, s, u, y, size }): Solid => {
    const at = place(course.road, s, u, y - 0.1 * size)
    return { kind: "capsule", id: -1e6 - id, grip: 0.4, from: at, to: at, radius: 0.9 * size }
  })
  if (works === null) return stones
  const [sign, barrier] = [boardAt(course, works, "sign"), boardAt(course, works, "barrier")]
  const slope = Math.SQRT1_2
  return [
    ...stones,
    {
      // It stands on one corner.
      kind: "box", id: -1e6 + 1, grip: 0.2, at: add(sign.at, scale(sign.y, 1.18)), half: [0.45, 0.45, 0.03],
      axes: [scale(add(sign.x, sign.y), slope), scale(sub(sign.y, sign.x), slope), sign.z]
    },
    // Nobody slides through below the planks, so they reach into the ground.
    {
      kind: "box", id: -1e6 + 2, grip: 0.2, at: add(barrier.at, scale(barrier.y, 0.24)), half: [0.78, 0.74, 0.03],
      axes: [barrier.x, barrier.y, barrier.z]
    }
  ]
}
