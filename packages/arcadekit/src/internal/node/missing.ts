/** What a page lacks of what its room told it of, because geometry takes longer to get there than the rest. */
import * as Schema from "effect/Schema"
import * as Vec2 from "../../math/Vec2.js"
import * as Vec3 from "../../math/Vec3.js"

/** It never changes, so two commits with the same one lack the same. */
export interface Lacks {
  /** Where something is that is not here. Such an area is neither ground nor a hole, and nobody knows what is there. */
  readonly areas: readonly Area[]
  /** What has more nodes than are here: the classes of those that are held back, and the parts that they have, such as a body. For a part, {@link ofClass} says of what class too. */
  readonly classes: ReadonlySet<string>
  /** Each value of a cell that names geometry that is not here, with the last one of that cell that had all of it. */
  readonly values: ReadonlyMap<unknown, unknown>
}
/** A part that nodes of one class have. What a mode declares is of the node that has the mode, and that one is here when only the mode is held back. */
export const ofClass = (part: string, type: string) => `${part} of ${type}`
/** What every tree lacks that is no page of a room, and most of the time a page too. */
export const nothing: Lacks = Object.freeze({ areas: Object.freeze([]), classes: new Set<string>(), values: new Map() })

const flat = Schema.Struct({ x: Schema.Finite, z: Schema.Finite })
/** Everything from one corner to the other, and what is missing there: ground at whatever height, a body in space, or a body in the plane. */
export type Area = typeof Area.Type
export const Area = Schema.Union([
  Schema.Struct({ of: Schema.Literal("ground"), min: flat, max: flat }),
  Schema.Struct({ of: Schema.Literal("space"), min: Vec3.schema, max: Vec3.schema }),
  Schema.Struct({ of: Schema.Literal("plane"), min: Vec2.schema, max: Vec2.schema })
])
type Axis = "x" | "y" | "z"
/** The axes along which an area has ends. */
export const axes: Readonly<Record<Area["of"], readonly Axis[]>> = { ground: ["x", "z"], space: ["x", "y", "z"], plane: ["x", "y"] }
/** The ends of an area, as numbers for each of its {@link axes}. */
export const endsOf = (area: Area) => area as { readonly min: Readonly<Record<Axis, number>>; readonly max: Readonly<Record<Axis, number>> }
function sameArea(a: Area, b: Area) {
  const one = endsOf(a), other = endsOf(b)
  return a.of === b.of && axes[a.of].every(axis => one.min[axis] === other.min[axis] && one.max[axis] === other.max[axis])
}

/** The same as the one before, when a page lacks nothing else now. */
export function lacking(before: Lacks, now: Lacks): Lacks {
  const { areas, classes, values } = now
  if (areas.length + classes.size + values.size === 0) return nothing
  const same = before.areas.length === areas.length && before.classes.size === classes.size && before.values.size === values.size &&
    [...values].every(([value, last]) => before.values.has(value) && before.values.get(value) === last) &&
    [...classes].every(name => before.classes.has(name)) &&
    areas.every((area, i) => sameArea(area, before.areas[i]!))
  return same ? before : Object.freeze(now)
}

/** The box around all that reaches so far from a place in space, however that is turned. */
export const inSpace = ({ x, y, z }: Vec3.Vec3, reach: number): Area =>
  ({ of: "space", min: { x: x - reach, y: y - reach, z: z - reach }, max: { x: x + reach, y: y + reach, z: z + reach } })
/** The same in the plane. */
export const inPlane = ({ x, y }: Vec2.Vec2, reach: number): Area =>
  ({ of: "plane", min: { x: x - reach, y: y - reach }, max: { x: x + reach, y: y + reach } })
