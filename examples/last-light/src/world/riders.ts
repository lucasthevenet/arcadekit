import type { Course } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import { place } from "../road/road.ts"
import type { Fallen } from "./camera.ts"
import type { Base, Layer } from "./layer.ts"
import type { Vec } from "./mesh.ts"
import type { SceneState } from "./scene.ts"

export interface Riders {
  readonly layer: Layer
  /** Move both bodies on, before the camera looks at them. */
  readonly update: (state: SceneState, dt: number, cut: boolean) => {
    /** 32 capsules of 8 floats: from, radius, to, unused. The player's 16 come first. */
    readonly bars: Float32Array
    /** The middle of the box the body map covers. */
    readonly center: Vec
    readonly fallen: Fallen | null
  }
}

/** The two skaters: their bodies, clothes and boards. */
export async function riders(_base: Base, course: Course, _ground: Ground): Promise<Riders> {
  return {
    layer: {},
    update: state => {
      const p = place(course.road, state.player.s, state.player.u)
      return { bars: new Float32Array(32 * 8), center: [p[0], p[1] + 0.8, p[2]], fallen: null }
    }
  }
}
