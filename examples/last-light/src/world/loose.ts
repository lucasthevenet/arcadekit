import type { Course } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import type { Base, Layer } from "./layer.ts"
import type { SolidPipelines } from "./solid.ts"

/** Things that move when they are hit: fallen stones and cones. */
export async function loose(_base: Base, _course: Course, _ground: Ground, _solid: SolidPipelines): Promise<Layer> {
  return {}
}
