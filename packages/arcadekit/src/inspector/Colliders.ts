/**
 * The physics geometry of a kernel scene, as line segments a view or an overlay can draw.
 *
 * A world belongs to its scene, so the lines come from one node's world and from nothing else. Read that world with
 * `Story.world`, `Local.world` or `h.world` and hand it here; the vertices are valid while the engine is open.
 */
import { compiledOf } from "../internal/kernel/contract.js"
import type { ShapeIn } from "../internal/kernel/reading.js"
import type * as Scene from "../Scene.js"

export interface Lines {
  readonly dimension: 2 | 3
  /** Pairs of endpoints in solver coordinates. Valid while the physics engine is open. */
  readonly vertices: Float32Array
}

/** One endpoint on its way to the screen, with the node it came from. */
export interface Point {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly dimension: 2 | 3
  readonly scene: string
  /** The node's path inside its session. */
  readonly path: string
  readonly tick: number
  /** The logical size of the surface the lines are drawn on. */
  readonly size: readonly [number, number]
}

export interface Options {
  /**
   * The canvas the overlay is drawn over and the logical size the panel draws in, asked for on each paint. A renderer
   * panel owns its canvas, so the page that mounted it says which one this is.
   */
  readonly surface: () => { readonly canvas: HTMLCanvasElement; readonly size: readonly [number, number] } | undefined
  /** Return logical surface coordinates, or `undefined` to clip a vertex. Defaults to x and y. */
  readonly project?: (point: Point) => { readonly x: number; readonly y: number } | undefined
  readonly visible?: boolean
  readonly color?: string
}

/**
 * The solvers of one node's ECS world, each as a flat list of line endpoints.
 *
 * @example
 * ```ts
 * import { Colliders } from "arcadekit/inspector"
 * import { Story } from "arcadekit/testing"
 *
 * declare const Landing: never
 * // const [solver] = Colliders.lines(Landing, story.world(Landing))
 * ```
 *
 * @category Collisions
 * @since 1.0.0-alpha.3
 */
export function lines<C extends Scene.AnyContract>(
  scene: C, world: ShapeIn<C>["world"] | undefined
): readonly Lines[] {
  if (world === undefined) return []
  const plan = compiledOf(scene)?.options.world
  const data = plan?.["~arcadekit/World"].metrics?.(world)
  return data?.physics.map(solver => ({ dimension: solver.dimension, vertices: solver.lines() })) ?? []
}
