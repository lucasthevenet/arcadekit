import * as Schema from "effect/Schema"
import { freeze } from "../../internal/data.js"
import * as Quat from "../../math/Quat.js"
import type * as Vec3 from "../../math/Vec3.js"
import { fault } from "../internal/hull.js"

const scalar = Schema.Finite.check(Schema.makeFilter(n => Number.isFinite(Math.fround(n))))
const radius = scalar.check(Schema.makeFilter(n => Math.fround(n) > 0))
// The solver receives half extents. Reject dimensions that collapse to zero in f32.
const extent = scalar.check(Schema.makeFilter(n => Math.fround(n / 2) > 0))
const primitive = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("sphere"), radius }),
  Schema.Struct({ kind: Schema.Literal("box"), width: extent, height: extent, depth: extent }),
  Schema.Struct({ kind: Schema.Literal("capsule"), length: extent, radius }),
  Schema.Struct({ kind: Schema.Literal("cylinder"), height: extent, radius }),
  Schema.Struct({ kind: Schema.Literal("cone"), height: extent, radius })
])
export type Primitive = typeof primitive.Type

const point = Schema.Struct({ x: scalar, y: scalar, z: scalar })
const hullSchema = Schema.Struct({ kind: Schema.Literal("hull"), points: Schema.Array(point).check(Schema.makeFilter(fault)) })
export type Hull = typeof hullSchema.Type

const part = Schema.Struct({
  shape: Schema.Union([primitive, hullSchema]),
  position: Schema.optionalKey(point),
  rotation: Schema.optionalKey(Quat.schema)
})
export type Part = typeof part.Type

const compoundSchema = Schema.Struct({ kind: Schema.Literal("compound"), parts: Schema.NonEmptyArray(part) })
export const schema = Schema.Union([primitive, hullSchema, compoundSchema])
export type Shape = typeof schema.Type

const check = Schema.decodeUnknownSync(primitive)
const checkHull = Schema.decodeUnknownSync(hullSchema)
const checkParts = Schema.decodeUnknownSync(compoundSchema, { onExcessProperty: "error" })

export const sphere = (radius: number): Primitive => freeze(check({ kind: "sphere", radius }))
/** Full dimensions along X, Y and Z, in metres. */
export const box = (width: number, height: number, depth: number): Primitive =>
  freeze(check({ kind: "box", width, height, depth }))
/** Length is the straight section along local Y between the rounded ends. */
export const capsule = (length: number, radius: number): Primitive => freeze(check({ kind: "capsule", length, radius }))
export const cylinder = (height: number, radius: number): Primitive => freeze(check({ kind: "cylinder", height, radius }))
export const cone = (height: number, radius: number): Primitive => freeze(check({ kind: "cone", height, radius }))

/**
 * The smallest convex solid around these points, in metres from the place of the body. Points inside it are no use, and
 * notches are filled. It has 4 to 256 points, and is at least 1/100 as thick as it is long.
 *
 * @example
 * ```ts
 * import { Body, Shape } from "arcadekit/physics/3d"
 *
 * export const wedge = Body.dynamic({ shape: Shape.hull([
 *   { x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { x: 2, y: 1, z: 0 },
 *   { x: 0, y: 0, z: 1 }, { x: 2, y: 0, z: 1 }, { x: 2, y: 1, z: 1 }
 * ]) })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const hull = (points: readonly Vec3.Vec3[]): Hull => freeze(checkHull({ kind: "hull", points }))

/** Primitives and hulls in body-local space. All parts share one material and contact identity. */
export const compound = (parts: readonly Part[]): Shape => freeze(checkParts({ kind: "compound", parts }))
