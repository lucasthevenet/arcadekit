/** `Spatial2D` of the design: an index over any list, and one index of nodes that the tree keeps. */
import type { Context, Effect, Option } from "effect"
import type { Node2D } from "arcadekit"
import type { Bounds2, Vec2 } from "arcadekit/math"
import type { Ref } from "../../../packages/arcadekit/dist/internal/node/cell.js"
import type { Current, Making } from "../../../packages/arcadekit/dist/internal/node/tree.js"

export interface Hit<out A> {
  readonly item: A
  /** The nearest point of its box. */
  readonly point: Vec2.Vec2
  readonly distance: number
}
export interface Filter<in A> {
  readonly where?: (item: A) => boolean
}
export interface Index<in out A> {
  readonly size: number
  /** In the order of the list. */
  readonly overlap: (box: Bounds2.Bounds2, filter?: Filter<A>) => readonly A[]
  /** Nearest first. Of two at one distance, the earlier one of the list. */
  readonly within: (point: Vec2.Vec2, radius: number, filter?: Filter<A>) => readonly Hit<A>[]
  readonly nearest: (point: Vec2.Vec2, options?: Filter<A> & { readonly maxDistance?: number }) => Option.Option<Hit<A>>
  readonly raycast: (origin: Vec2.Vec2, direction: Vec2.Vec2, maxDistance: number, filter?: Filter<A>) => Option.Option<Hit<A>>
}
export declare const grid: <A>(
  items: readonly A[], bounds: (item: A) => Bounds2.Bounds2, options: { readonly cellSize: number }
) => Index<A>
export declare const bvh: <A>(items: readonly A[], bounds: (item: A) => Bounds2.Bounds2) => Index<A>

/** Put this node in the index of its game, as a circle around its place. */
export declare const member: (options?: { readonly radius?: number }) => Effect.Effect<void, never, Making>
/** A member, as it was after the last tick. */
export interface Near<out Shape> {
  readonly node: Ref
  /** What the node offers, as `Node.part` gives it. */
  readonly part: Shape
  readonly pose: Node2D.Pose
  /** To its edge. Zero inside. */
  readonly distance: number
}
/** The nearest member of a class, without the asker. */
export declare const nearest: <Self, Shape>(
  type: Context.Service<Self, Shape>, options?: { readonly within?: number }
) => Effect.Effect<Option.Option<Near<Shape>>, never, Current>
