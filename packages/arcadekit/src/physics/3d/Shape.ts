import * as Schema from "effect/Schema"
import { freeze } from "../../internal/data.js"
import { geometryOf, isTile, key, type Named, naming } from "../../internal/geometry.js"
import * as Quat from "../../math/Quat.js"
import type * as Vec3 from "../../math/Vec3.js"
import { fault } from "../internal/hull.js"
import { boxOf, pack, unpack } from "../internal/mesh.js"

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
/**
 * A surface without an inside, in the box from `min` to `max`. It holds the name of its triangles, which is the same for the
 * same numbers and for no others. `read` returns the numbers. {@link mesh} makes one, and a copy with `{ ...mesh }` is good
 * too. What only looks like one has no triangles, and no body takes it.
 */
export interface Mesh extends Named {
  readonly kind: "mesh"
  readonly min: Vec3.Vec3
  readonly max: Vec3.Vec3
}
const hasFields = Schema.is(Schema.Struct({ kind: Schema.Literal("mesh"), [key]: Schema.String, min: point, max: point }))
// It passes on the object that it gets, because the triangles hang on that.
const meshSchema = Schema.declare((value): value is Mesh => hasFields(value) && !isTile(value[key]) && geometryOf(value) !== undefined, {
  expected: "a mesh with its triangles. Make it with Shape.mesh", "~sentinels": [{ key: "kind", literal: "mesh" }]
})

/** Every shape with an inside. */
export const solid = Schema.Union([primitive, hullSchema, compoundSchema])
export type Solid = typeof solid.Type
export const schema = Schema.Union([primitive, hullSchema, compoundSchema, meshSchema])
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
export const compound = (parts: readonly Part[]): Solid => freeze(checkParts({ kind: "compound", parts }))

/**
 * A surface of triangles, such as a cave or the ground of a level. It stops bodies from both sides. `vertices` has three
 * numbers for each vertex, in metres from the place of the body, and `triangles` has three indices for each triangle.
 *
 * A mesh has no inside, so only a fixed or a kinematic body takes one, and no area or sensor does.
 *
 * State and checkpoints hold the name of a mesh and not its triangles, which `make` gives again in every match that is
 * loaded. A mesh that a handler makes comes along with each checkpoint as long as something in the match has it.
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
}): Mesh => {
  const words = pack(vertices, triangles)
  return freeze({ kind: "mesh", ...naming(words), ...boxOf(words) })
}

/**
 * The numbers of a mesh, for a solver or to draw it. The arrays are copies.
 *
 * @throws a `TypeError` for what `Shape.mesh` did not make.
 * @category Accessors
 * @since 1.0.0-alpha.3
 */
export function read(mesh: Mesh): { readonly vertices: Float32Array<ArrayBuffer>; readonly triangles: Uint32Array<ArrayBuffer> } {
  const words = geometryOf(mesh)?.words
  if (!words) throw new TypeError("This mesh has no triangles. Make it with Shape.mesh")
  const { vertices, triangles } = unpack(words)
  return { vertices: vertices.slice(), triangles: triangles.slice() }
}
