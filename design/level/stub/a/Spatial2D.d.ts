/** `Spatial2D` of shape A: the tree keeps one index of the nodes that ask to be in it, as a solver keeps its bodies. */
import type { Context, Effect, Option } from "effect"
import type { Node2D } from "arcadekit"
import type { Ref } from "../../../../packages/arcadekit/dist/internal/node/cell.js"
import type { Current, Making } from "../../../../packages/arcadekit/dist/internal/node/tree.js"

export * from "../../../../packages/arcadekit/dist/spatial/Spatial2D.js"

/** Put this node in the index of its game, as a circle around its place. */
export declare const member: (options?: { readonly radius?: number }) => Effect.Effect<void, never, Making>
/** The nearest member of a class, as of the last tick. */
export declare const nearest: <Self, Shape>(type: Context.Service<Self, Shape>, options?: { readonly within?: number }) =>
  Effect.Effect<Option.Option<{ readonly node: Ref; readonly part: Shape; readonly pose: Node2D.Pose; readonly distance: number }>, never, Current>
