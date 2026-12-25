import type { Course } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import type { Base, Layer } from "./layer.ts"
import type { SolidPipelines } from "./solid.ts"

/** What people put beside the road: poles and their wires, rails, signs, posts and fences. */
export async function roadside(_base: Base, _course: Course, _ground: Ground, _solid: SolidPipelines): Promise<Layer> {
  return {}
}
