import type { Course } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import type { Base, Layer } from "./layer.ts"
import type { SolidPipelines } from "./solid.ts"

/** Everything that grows: grass that moves in the wind, brush and trees. */
export async function plants(_base: Base, _course: Course, _ground: Ground, _solid: SolidPipelines): Promise<Layer> {
  return {}
}
