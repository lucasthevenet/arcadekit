import type { Course } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import type { Base, Layer } from "./layer.ts"
import type { SolidPipelines } from "./solid.ts"

/** Cars that come up the road or roll down it. */
export async function cars(_base: Base, _course: Course, _ground: Ground, _solid: SolidPipelines): Promise<Layer> {
  return {}
}
