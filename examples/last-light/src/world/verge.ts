import type { Course } from "../road/courses.ts"
import { clamp, halfWidth, mix, smooth, type Road } from "../road/road.ts"
import { random } from "./noise.ts"

export type Side = -1 | 1

/** What people have put beside a road. Signs, the start and the finish follow from the course alone. */
export interface Roadside {
  /** Whether a guard rail is needed at a place. */
  readonly rail: (course: Course, s: number, side: Side) => boolean
  /** The side on which the poles with their wires stand. */
  readonly poles: Side | null
  /** Whether a wire fence may run there, five metres from the asphalt. */
  readonly fence: (course: Course, s: number, side: Side) => boolean
  readonly reflectors: boolean
}

export type Stretch = readonly [start: number, end: number]

/** The stretches of road where `holds` is true, and that go on for at least `least` metres. */
function stretches(length: number, least: number, holds: (s: number) => boolean): readonly Stretch[] {
  const found: Stretch[] = []
  let start: number | null = null
  for (let s = 0; s <= length; s += 2) {
    if (holds(s) && s < length) start ??= s
    else if (start !== null) {
      if (s - start >= least) found.push([start, s])
      start = null
    }
  }
  return found
}

interface Bend {
  readonly start: number
  readonly end: number
  /** 1 bends right, -1 bends left. */
  readonly side: number
  /** The smallest radius in metres. */
  readonly radius: number
}

function bendsOf({ length, curvature }: Road): readonly Bend[] {
  return [1, -1]
    .flatMap(side =>
      stretches(length, 12, s => curvature(s) * side > 1 / 110).map(([start, end]): Bend => {
        let sharpest = 0
        for (let s = start; s <= end; s += 2) sharpest = Math.max(sharpest, curvature(s) * side)
        return { start, end, side, radius: 1 / sharpest }
      })
    )
    .sort((a, b) => a.start - b.start)
}

/** A place beside the road, and how far a thing there turns away from the road's own heading. */
export interface Post {
  readonly s: number
  readonly u: number
  readonly turn: number
}
export type Sign = Post &
  (
    | { readonly kind: "bend" | "winding"; readonly side: number; readonly advice: "25" | "30" | null }
    | { readonly kind: "chevron"; readonly side: number }
    | { readonly kind: "limit" }
  )

function signsOf({ road, start, finish }: Course): readonly Sign[] {
  const signs: Sign[] = []
  const u = halfWidth + 1.75
  const bends = bendsOf(road)
  bends.forEach(({ start: from, end, side, radius }, i) => {
    const next = bends[i + 1]
    const winding = next !== undefined && next.side !== side && next.start - end < 62
    const s = from - 44
    if (radius < 82 && s > 8 && !signs.some(sign => Math.abs(sign.s - s) < 30)) {
      const advice = radius < 45 ? "25" : radius < 65 ? "30" : null
      signs.push({ kind: winding ? "winding" : "bend", s, u, turn: -0.06, side, advice })
    }
    if (radius < 50) {
      const out = halfWidth + (side > 0 ? 1.7 : 1.5)
      for (let at = from + 14; at < end; at += 13) {
        signs.push({ kind: "chevron", s: at, u: -side * out, turn: -0.18 * side, side })
      }
    }
  })
  const straights = stretches(road.length, 50, s => s > start && s < finish && Math.abs(road.curvature(s)) < 1 / 400)
  const longest = [...straights].sort((a, b) => b[1] - b[0] - (a[1] - a[0])).slice(0, 2)
  return [...signs, ...longest.map(([from]): Sign => ({ kind: "limit", s: from + 12, u, turn: -0.05 }))]
}

/** Poles stand closer together in bends, so that their wires follow the road. */
function polesOf({ road }: Course, side: Side) {
  const luck = random(71)
  const poles: { readonly s: number; readonly u: number }[] = []
  for (let s = 14; s < road.length - 4; ) {
    poles.push({ s, u: side * (halfWidth + 3.1 + 0.8 * luck()) })
    let sharpest = 0
    for (let ahead = 0; ahead < 60; ahead += 5) {
      sharpest = Math.max(sharpest, Math.abs(road.curvature(clamp(s + ahead, 0, road.length))))
    }
    s += mix(58, 45, smooth(1 / 200, 1 / 60, sharpest))
  }
  return poles
}

const sides = [-1, 1] as const
/** Metres from one post of a fence to the next. */
export const fenceStep = 3.2

/** Where people have put things beside the road. All of it follows from the course and the rules of its theme. */
export function verge(course: Course, rules: Roadside) {
  const { road } = course
  const rails = sides.flatMap(side =>
    stretches(road.length, 20, s => rules.rail(course, s, side)).map(stretch => ({ stretch, side }))
  )
  const signs = signsOf(course)
  const poles = rules.poles ? polesOf(course, rules.poles) : []

  // Reflectors stand closer together where the road bends.
  const reflectors: { readonly s: number; readonly u: number }[] = []
  for (const side of rules.reflectors ? sides : []) {
    for (let s = 6; s < road.length - 6; s += mix(26, 13, smooth(1 / 200, 1 / 60, Math.abs(road.curvature(s))))) {
      const railed = rails.some(({ stretch: [a, b], side: own }) => own === side && s > a - 3 && s < b + 3)
      const taken = signs.some(sign => Math.sign(sign.u) === side && Math.abs(sign.s - s) < 3)
      if (!railed && !taken) reflectors.push({ s, u: side * (halfWidth + 0.78) })
    }
  }

  const fences = sides.flatMap(side =>
    stretches(road.length, 36, s => rules.fence(course, s, side)).map(stretch => ({ stretch, u: side * (halfWidth + 5) }))
  )

  return {
    rails,
    signs,
    poles,
    reflectors,
    fences,
    /** The gate stands on the chequered line, each of its masts `u` metres from the middle of the road. */
    gate: { s: course.finish + 0.48, u: halfWidth + 1.5 },
    /** Slim masts at the start and before the finish. */
    pennants: ([[course.start, 4.6], [course.finish - 9, 5], [course.finish - 18, 5]] as const).flatMap(([s, u]) =>
      sides.map(side => ({ s, u: side * u }))
    ),
    /** Whether nothing stands within `gap` metres of a place, and no sign hides behind it. */
    clear(s: number, u: number, gap: number) {
      const near = (post: { readonly s: number; readonly u: number }, before: number) =>
        Math.abs(post.u - u) < gap && post.s > s - gap && post.s < s + before
      return (
        !signs.some(post => near(post, gap + 9)) &&
        !poles.some(post => near(post, gap)) &&
        !reflectors.some(post => near(post, gap)) &&
        !fences.some(({ stretch: [a, b], u: line }) => Math.abs(line - u) < gap * 0.5 && s > a - gap && s < b + gap)
      )
    }
  }
}
export type Verge = ReturnType<typeof verge>
