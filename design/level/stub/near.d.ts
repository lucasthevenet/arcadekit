/** What `Node2D` and `Node3D` gain. Everything else in them stays. */
import type { Context, Effect } from "effect"
import type { Ref } from "../../../packages/arcadekit/dist/internal/node/cell.js"
import type { Current } from "../../../packages/arcadekit/dist/internal/node/tree.js"

interface Near<out Shape, Pose> {
  readonly node: Ref
  /** What the node offers, as `Node.part` gives it. */
  readonly part: Shape
  readonly pose: Pose
  readonly distance: number
}
interface NearOptions<At> {
  readonly within?: number
  /** The place of the asker, if left out. */
  readonly from?: At
}

declare module "../../../packages/arcadekit/dist/Node2D.js" {
  /** The nodes of one class by how far they are, nearest first, without the asker. */
  export const near: <Self, Shape>(
    type: Context.Service<Self, Shape>, options?: NearOptions<At>
  ) => Effect.Effect<readonly Near<Shape, Pose>[], never, Current>
}
declare module "../../../packages/arcadekit/dist/Node3D.js" {
  export const near: <Self, Shape>(
    type: Context.Service<Self, Shape>, options?: NearOptions<At>
  ) => Effect.Effect<readonly Near<Shape, Pose>[], never, Current>
}
