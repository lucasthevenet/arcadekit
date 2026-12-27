/** `Spatial2D` of the recommended shape: an index over any list, which gives back what the list holds. */
import type { Option } from "effect"
import type { Bounds2, Vec2 } from "arcadekit/math"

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
