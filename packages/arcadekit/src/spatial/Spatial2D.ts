import type { Bounds2 } from "../math/Bounds2.js"
import * as Vec2 from "../math/Vec2.js"
import * as Indexes from "./indexes.js"

export type Entry = Indexes.Entry<Bounds2>
export type Hit = Indexes.Hit<Vec2.Vec2>
export type Index = Indexes.Index<Vec2.Vec2, Bounds2>
export type { Filter } from "./indexes.js"

const api = Indexes.indexes<Vec2.Vec2, Bounds2>(2, v => [v.x, v.y, 0], Vec2.make)

/** Snapshot entries in a uniform grid. Cell size is in world units. */
export const grid: (entries: readonly Entry[], options: { readonly cellSize: number }) => Index = api.grid
/** Snapshot entries in a bounding volume hierarchy. */
export const bvh: (entries: readonly Entry[]) => Index = api.bvh
