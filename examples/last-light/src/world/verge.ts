import type { Course } from "../road/courses.ts"
import { clamp, halfWidth, mix, smooth, type Road } from "../road/road.ts"
import { random } from "./noise.ts"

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

/** Poles stand on the side of the hill, closer together in bends so that their wires follow the road. */
function polesOf({ road }: Course) {
  const luck = random(71)
  const poles: { readonly s: number; readonly u: number }[] = []
  for (let s = 14; s < road.length - 4; ) {
    poles.push({ s, u: halfWidth + 3.1 + 0.8 * luck() })
    let sharpest = 0
    for (let ahead = 0; ahead < 60; ahead += 5) {
      sharpest = Math.max(sharpest, Math.abs(road.curvature(clamp(s + ahead, 0, road.length))))
    }
    s += mix(58, 45, smooth(1 / 200, 1 / 60, sharpest))
  }
  return poles
}

/** Where people have put things beside the road. All of it follows from how the road bends and how the land falls. */
export function verge(course: Course) {
  const { road, profile } = course
  // Rails stand where a slip on a bend would end in the sea.
  const rails = stretches(road.length, 20, s =>
    [-10, 0, 10].some(
      ahead => road.curvature(clamp(s + ahead, 0, road.length)) > 1 / 75 && profile(s, -halfWidth - 10) < -3.6
    )
  )
  const signs = signsOf(course)
  const poles = polesOf(course)

  // Reflectors stand closer together where the road bends.
  const reflectors: { readonly s: number; readonly u: number }[] = []
  for (const side of [-1, 1]) {
    for (let s = 6; s < road.length - 6; s += mix(26, 13, smooth(1 / 200, 1 / 60, Math.abs(road.curvature(s))))) {
      const railed = side < 0 && rails.some(([a, b]) => s > a - 3 && s < b + 3)
      const taken = signs.some(sign => Math.sign(sign.u) === side && Math.abs(sign.s - s) < 3)
      if (!railed && !taken) reflectors.push({ s, u: side * (halfWidth + 0.78) })
    }
  }

  // Wire fences run where the land beside the road is level enough to keep cattle on.
  const fences = [-1, 1].flatMap(side => {
    const u = side * (halfWidth + 5)
    const level = (s: number) => Math.abs(profile(s, u)) < 0.7 && Math.abs(profile(s, u + side * 4)) < 1.3
    return stretches(road.length, 36, level).map(stretch => ({ stretch, u }))
  })

  return {
    rails,
    signs,
    poles,
    reflectors,
    fences,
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
