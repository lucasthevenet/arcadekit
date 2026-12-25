import type { Course } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import type { Base, Layer } from "./layer.ts"
import type { SolidPipelines } from "./solid.ts"

/** What a ride leaves behind: skid marks, smoke from the wheels, dust and sparks. */
export async function dust(_base: Base, _course: Course, _ground: Ground, _solid: SolidPipelines): Promise<Layer> {
  return {}
}
