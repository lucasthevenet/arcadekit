import * as Schema from "effect/Schema"
import { freeze } from "../../internal/data.js"
import * as Quat from "../../math/Quat.js"
import type * as Vec3 from "../../math/Vec3.js"
import { fault } from "../internal/hull.js"
import { pack, unpack } from "../internal/mesh.js"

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
const meshSchema = Schema.Struct({ kind: Schema.Literal("mesh"), vertices: Schema.String, triangles: Schema.String })
  .check(Schema.makeFilter(mesh => {
    const found = unpack(mesh)
    return typeof found === "string" ? found : undefined
  }))
/** A surface without an inside. Its numbers are kept as text, and `read` returns them. */
export type Mesh = typeof meshSchema.Type

/** Every shape with an inside. */
export const solid = Schema.Union([primitive, hullSchema, compoundSchema])
export type Solid = typeof solid.Type
export const schema = Schema.Union([primitive, hullSchema, compoundSchema, meshSchema])
export type Shape = typeof schema.Type

const check = Schema.decodeUnknownSync(primitive)
const checkHull = Schema.decodeUnknownSync(hullSchema)
const checkMesh = Schema.decodeUnknownSync(meshSchema)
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
export const compound = (parts: readonly Part[]): Solid => freeze(checkParts({ kind: "compound", parts }))

/**
 * A surface of triangles, such as a cave or the ground of a level. It stops bodies from both sides. `vertices` has three
 * numbers for each vertex, in metres from the place of the body, and `triangles` has three indices for each triangle.
 *
 * A mesh has no inside, so only a fixed or a kinematic body takes one, and no area or sensor does. Every checkpoint holds
 * the whole mesh, so give the body a simpler one than you draw.
 *
 * @example
 * ```ts
 * import { Body, Shape } from "arcadekit/physics/3d"
 *
 * // Two halves of a valley, which meet at x = 0.
 * export const valley = Body.fixed({ shape: Shape.mesh({
 *   vertices: [-5, 2, -5, -5, 2, 5, 0, 0, -5, 0, 0, 5, 5, 2, -5, 5, 2, 5],
 *   triangles: [0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5]
 * }) })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const mesh = ({ vertices, triangles }: {
  readonly vertices: ArrayLike<number>
  readonly triangles: ArrayLike<number>
}): Mesh => freeze(checkMesh({ kind: "mesh", ...pack(vertices, triangles) }))

/**
 * The numbers of a mesh, for a solver or to draw it. The arrays are copies.
 *
 * @throws a `TypeError` for a mesh that `Shape.mesh` would refuse.
 * @category Accessors
 * @since 1.0.0-alpha.3
 */
export function read(mesh: Mesh): { readonly vertices: Float32Array<ArrayBuffer>; readonly triangles: Uint32Array<ArrayBuffer> } {
  const found = unpack(mesh)
  if (typeof found === "string") throw new TypeError(found)
  return found
}
