import type { Bounds2 } from "../math/Bounds2.js"
import * as Vec2 from "../math/Vec2.js"
import * as Indexes from "./indexes.js"

export type Hit<A> = Indexes.Hit<A, Vec2.Vec2>
export type Index<A> = Indexes.Index<A, Vec2.Vec2, Bounds2>
export type { Filter } from "./indexes.js"

const api = Indexes.indexes<Vec2.Vec2, Bounds2>(2, v => [v.x, v.y, 0], Vec2.make)

/** Index the items of a list by their boxes in a uniform grid. Cell size is in world units. */
export const grid: <A>(
  items: readonly A[], bounds: (item: A) => Bounds2, options: { readonly cellSize: number }
) => Index<A> = api.grid
/** Index the items of a list by their boxes in a bounding volume hierarchy. */
export const bvh: <A>(items: readonly A[], bounds: (item: A) => Bounds2) => Index<A> = api.bvh
