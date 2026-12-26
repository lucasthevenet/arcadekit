import type { Course, CourseId } from "../road/courses.ts"
import type { Road } from "../road/road.ts"

/** Cars drive on the right. `down` goes with the riders, `up` comes towards them in the other lane. */
export type Way = "up" | "down"

/**
 * A place by the straight it lies on, counted from the one the ride starts on, and the share of that straight that is
 * behind it. The road can be redrawn, and whatever belongs to a straight moves with it.
 */
type Spot = readonly [straight: number, share: number]

interface Encounter<Place> {
  readonly at: Place
  readonly way: Way
  readonly cruise: number
}

/** What waits on a road beside the road itself. */
interface Plan<Place> {
  readonly start: {
    readonly speed: number
    readonly player: number
    readonly rival: number
    /** How far ahead the rival starts. */
    readonly gap: number
  }
  /** A beginner is helped as far as the first of these places and rides alone from the second. */
  readonly guided: readonly [Place, Place]
  /** Where a beginner hears of the tuck and of the slide. */
  readonly hints: { readonly tuck: Place; readonly slide: Place }
  /** Seconds that earn nothing. Every second below them pays, the later ones more. */
  readonly par: number
  /** The first ride is the same for everybody. */
  readonly first: readonly Encounter<Place>[]
  /** Places with enough view for a car, and who may turn up there. */
  readonly spots: readonly { readonly at: Place; readonly ways: readonly Way[] }[]
  /** Where stones may come down, under a hill, and where the right lane may be closed from. */
  readonly rocks: readonly Place[]
  readonly works: readonly Place[]
}
/** A plan with its places in metres along the road. */
export type RidePlan = Plan<number>

const plans: Readonly<Record<CourseId, Plan<Spot>>> = {
  coast: {
    start: { speed: 18, player: 1.7, rival: 0.7, gap: 8 },
    guided: [[1, 0], [1, 0.8]],
    hints: { tuck: [1, 0.1], slide: [2, 0] },
    par: 62,
    first: [
      { at: [3, 0.4], way: "up", cruise: 14 },
      { at: [5, 0.4], way: "up", cruise: 13 },
      { at: [6, 0.4], way: "down", cruise: 12.5 },
      { at: [7, 0.15], way: "up", cruise: 15 }
    ],
    spots: [
      { at: [1, 0.5], ways: ["up"] },
      { at: [2, 0.5], ways: ["up"] },
      { at: [3, 0.5], ways: ["up", "down"] },
      { at: [4, 0.5], ways: ["up"] },
      { at: [5, 0.25], ways: ["up", "down"] },
      { at: [5, 0.8], ways: ["up", "down"] },
      { at: [6, 0.5], ways: ["up", "down"] },
      { at: [7, 0.15], ways: ["up", "down"] }
    ],
    rocks: [[3, 0.75], [5, 0.72]],
    works: [[3, 0.22], [7, 0.05]]
  },
  canyon: {
    start: { speed: 18, player: 1.7, rival: 0.7, gap: 8 },
    guided: [[1, 0], [1, 0.5]],
    hints: { tuck: [1, 0.1], slide: [2, 0.4] },
    par: 64,
    first: [
      { at: [1, 0.55], way: "up", cruise: 14 },
      { at: [3, 0.5], way: "up", cruise: 14 },
      { at: [5, 0.12], way: "down", cruise: 12.5 }
    ],
    spots: [
      { at: [0, 1], ways: ["up"] },
      { at: [1, 0.25], ways: ["up", "down"] },
      { at: [1, 0.85], ways: ["up"] },
      { at: [2, 0.45], ways: ["up", "down"] },
      { at: [3, 0.5], ways: ["up", "down"] },
      { at: [4, 0.5], ways: ["up"] },
      { at: [5, 0.15], ways: ["up", "down"] }
    ],
    rocks: [[1, 0.6], [3, 0.6]],
    works: [[1, 0.2], [5, 0]]
  },
  forest: {
    start: { speed: 18, player: 1.7, rival: 0.7, gap: 8 },
    guided: [[1, 0], [1, 0.8]],
    hints: { tuck: [1, 0.1], slide: [3, 0.4] },
    par: 64,
    first: [
      { at: [1, 0.5], way: "up", cruise: 13 },
      { at: [2, 0.5], way: "up", cruise: 14 },
      { at: [4, 0.5], way: "up", cruise: 14 },
      { at: [5, 0.6], way: "down", cruise: 12 }
    ],
    spots: [
      { at: [1, 0.5], ways: ["up", "down"] },
      { at: [2, 0.5], ways: ["up", "down"] },
      { at: [3, 0.5], ways: ["up"] },
      { at: [4, 0.6], ways: ["up", "down"] },
      { at: [5, 0.5], ways: ["up", "down"] },
      { at: [6, 0], ways: ["up", "down"] }
    ],
    rocks: [[2, 0.7], [4, 0.6]],
    works: [[2, 0.1], [3, 0.05]]
  }
}

/** Everything flat enough to see down, from metre to metre. */
function straights(road: Road) {
  const found: (readonly [number, number])[] = []
  let from: number | null = 0
  for (let s = 0; s <= road.length; s += 2) {
    const flat = Math.abs(road.curvature(s)) < 0.003 && s < road.length - 2
    if (flat) from ??= s
    else if (from !== null) {
      if (s - from >= 20) found.push([from, s])
      from = null
    }
  }
  return found
}

const resolved = new Map<Course, RidePlan>()

export function planOf(course: Course): RidePlan {
  const known = resolved.get(course)
  if (known) return known
  const stretches = straights(course.road)
  const metre = ([straight, share]: Spot) => {
    const stretch = stretches[straight]
    if (!stretch) throw new RangeError(`${course.title} has no straight ${straight}`)
    return stretch[0] + (stretch[1] - stretch[0]) * share
  }
  const { guided, hints, first, spots, rocks, works, ...same } = plans[course.id]
  const plan: RidePlan = {
    ...same,
    guided: [metre(guided[0]), metre(guided[1])],
    hints: { tuck: metre(hints.tuck), slide: metre(hints.slide) },
    first: first.map(one => ({ ...one, at: metre(one.at) })),
    spots: spots.map(one => ({ ...one, at: metre(one.at) })),
    rocks: rocks.map(metre),
    works: works.map(metre)
  }
  resolved.set(course, plan)
  return plan
}
