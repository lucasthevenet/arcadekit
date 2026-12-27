import type { Bounds3 } from "../math/Bounds3.js"
import * as Vec3 from "../math/Vec3.js"
import * as Indexes from "./indexes.js"

export type Hit<A> = Indexes.Hit<A, Vec3.Vec3>
export type Index<A> = Indexes.Index<A, Vec3.Vec3, Bounds3>
export type { Filter } from "./indexes.js"

const api = Indexes.indexes<Vec3.Vec3, Bounds3>(3, v => [v.x, v.y, v.z], Vec3.make)

/** Index the items of a list by their boxes in a uniform grid. Cell size is in world units. */
export const grid: <A>(
  items: readonly A[], bounds: (item: A) => Bounds3, options: { readonly cellSize: number }
) => Index<A> = api.grid
/** Index the items of a list by their boxes in a bounding volume hierarchy. */
export const bvh: <A>(items: readonly A[], bounds: (item: A) => Bounds3) => Index<A> = api.bvh
