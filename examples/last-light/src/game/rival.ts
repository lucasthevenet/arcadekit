import type { CourseId } from "../road/courses.ts"
import { clamp } from "../road/road.ts"

/** How the rival rides one road, in seconds: the first time you meet him, on his best day and on his worst. */
interface Pace {
  readonly first: number
  readonly fastest: number
  readonly slowest: number
}

export const paces: Readonly<Record<CourseId, Pace>> = {
  coast: { first: 52, fastest: 45.8, slowest: 54.5 },
  canyon: { first: 55, fastest: 48.1, slowest: 59 },
  forest: { first: 54.5, fastest: 50, slowest: 57.5 }
}

/** The rival means to be a little faster than your best ride. The better you are, the smaller the next step. */
export function goal(course: CourseId, best: number | null) {
  const { first, fastest, slowest } = paces[course]
  if (best === null) return first
  return clamp(best - clamp(0.08 * (best - fastest), 0.1, 0.6), fastest, slowest)
}
