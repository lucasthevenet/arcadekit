import type { Bounds3 } from "../math/Bounds3.js"
import * as Vec3 from "../math/Vec3.js"
import * as Indexes from "./indexes.js"

export type Entry = Indexes.Entry<Bounds3>
export type Hit = Indexes.Hit<Vec3.Vec3>
export type Index = Indexes.Index<Vec3.Vec3, Bounds3>
export type { Filter } from "./indexes.js"

const api = Indexes.indexes<Vec3.Vec3, Bounds3>(3, v => [v.x, v.y, v.z], Vec3.make)

/** Snapshot entries in a uniform grid. Cell size is in world units. */
export const grid: (entries: readonly Entry[], options: { readonly cellSize: number }) => Index = api.grid
/** Snapshot entries in a bounding volume hierarchy. */
export const bvh: (entries: readonly Entry[]) => Index = api.bvh
