import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import { freeze } from "../../internal/data.js"
import * as Quat from "../../math/Quat.js"
import type * as Vec3 from "../../math/Vec3.js"
import { fault } from "../internal/hull.js"
import * as Heights from "../internal/heightfield.js"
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

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
const heightfieldSchema = Schema.Struct({
  kind: Schema.Literal("heightfield"), cell: radius, columns: count, rows: count, step: radius, heights: Schema.String
}).check(Schema.makeFilter(Heights.fault))
/**
 * Ground with hills: a surface without an inside. `heights` is the text of a 16-bit number for each corner, in steps of
 * `step` metres, and `read` and `groundAt` return metres.
 */
export type Heightfield = typeof heightfieldSchema.Type
/** The shapes without an inside. Only a fixed or a kinematic body takes one. */
export type Surface = Mesh | Heightfield

/** Every shape with an inside. */
export const solid = Schema.Union([primitive, hullSchema, compoundSchema])
export type Solid = typeof solid.Type
export const schema = Schema.Union([primitive, hullSchema, compoundSchema, meshSchema, heightfieldSchema])
export type Shape = typeof schema.Type

const check = Schema.decodeUnknownSync(primitive)
const checkHull = Schema.decodeUnknownSync(hullSchema)
const checkMesh = Schema.decodeUnknownSync(meshSchema)
const checkGrid = Schema.decodeUnknownSync(Schema.Struct({ cell: radius, columns: count, rows: count }))
const checkHeightfield = Schema.decodeUnknownSync(heightfieldSchema)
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
 * Ground with hills, from a height for each corner of a grid. It is `columns` cells wide along X and `rows` along Z, and the
 * place of the body is in its middle. `height` is asked once for each corner, by its place in metres and its number from 0.
 * Return `null` for a hole. Calculate with `arcadekit/math`, because `Math.sin` can differ between browsers.
 *
 * @throws a `TypeError` that names the corner whose height is no number or out of reach.
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function heightfield({ height, ...grid }: {
  /** Side of a cell, in metres. */
  readonly cell: number
  readonly columns: number
  readonly rows: number
  readonly height: Heights.Height
}): Heightfield {
  const { cell, columns, rows } = checkGrid(grid)
  return freeze(checkHeightfield({ kind: "heightfield", ...Heights.pack(cell, columns, rows, height) }))
}

/**
 * The same ground with other heights, for a crater or a road. `change` is asked for each corner, and one that it returns as
 * it was stays as it was. Give the result to the `definition` of the body.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const sculpt = (
  ground: Heightfield, change: (height: number | null, x: number, z: number, column: number, row: number) => number | null
): Heightfield => freeze(checkHeightfield({ kind: "heightfield", ...Heights.sculpt(ground, change) }))

/**
 * The ground of a heightfield above or below a place, all in the space of the body. None outside of the grid and in a hole.
 * It needs no solver, so it also works in `make`, before the first tick.
 *
 * @category Accessors
 * @since 1.0.0-alpha.3
 */
export const groundAt = (ground: Heightfield, { x, z }: { readonly x: number; readonly z: number }): Option.Option<{
  readonly height: number
  readonly normal: Vec3.Vec3
}> => Option.fromUndefinedOr(Heights.groundAt(ground, x, z))

/**
 * The triangles of a surface, for a solver or to draw it. The arrays are copies.
 *
 * @throws a `TypeError` for a surface that its constructor would refuse.
 * @category Accessors
 * @since 1.0.0-alpha.3
 */
export function read(surface: Surface): { readonly vertices: Float32Array<ArrayBuffer>; readonly triangles: Uint32Array<ArrayBuffer> } {
  if (surface.kind === "heightfield") return Heights.read(surface)
  const found = unpack(surface)
  if (typeof found === "string") throw new TypeError(found)
  return found
}
/**
 * The height of each corner in metres, one row along X after another, and NaN in a hole. For a solver, or a map.
 *
 * @category Accessors
 * @since 1.0.0-alpha.3
 */
export const heights: (ground: Heightfield) => Float32Array = Heights.heightsOf
