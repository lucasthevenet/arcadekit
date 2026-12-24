/** Roads by name. Each is built once, on first use, and never changes. */
import { build, type Track } from "./track.ts"
import type { CourseId } from "./course.ts"
import { courses } from "./courses.ts"

export { CourseId } from "./course.ts"
export { courses } from "./courses.ts"
export { type Frame, frameAt, gap, lift, sample, span, type Track } from "./track.ts"

const built = new Map<CourseId, Track>()

export function trackOf(id: CourseId): Track {
  let track = built.get(id)
  if (track === undefined) built.set(id, track = build(courses[id]))
  return track
}
