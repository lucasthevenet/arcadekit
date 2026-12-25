import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Base64 from "effect/encoding/Base64"
import { freeze } from "../../internal/data.js"
import * as Quat from "../../math/Quat.js"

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

const part = Schema.Struct({
  shape: primitive,
  position: Schema.optionalKey(Schema.Struct({ x: scalar, y: scalar, z: scalar })),
  rotation: Schema.optionalKey(Quat.schema)
})
export type Part = typeof part.Type

const compoundSchema = Schema.Struct({ kind: Schema.Literal("compound"), parts: Schema.NonEmptyArray(part) })
export const schema = Schema.Union([primitive, compoundSchema])
export type Shape = typeof schema.Type

/** Largest size and height of a field in metres. The solver aborts from about 1e20, and f32 is down to steps of 6 cm here. */
const farthest = 1e6
/** Most cells of a field. Every tick saves the whole field again, at about 5 bytes a cell. */
const mostCells = 256 * 256
const side = extent.check(Schema.isLessThanOrEqualTo(farthest))
const count = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: mostCells }))
const grid = { width: side, depth: side, columns: count, rows: count }
const fits = ({ columns, rows }: { readonly columns: number; readonly rows: number }) =>
  columns * rows <= mostCells || `Expected at most ${mostCells} cells`

/** Check that the text holds one usable height for every corner. */
function filled({ columns, rows, heights }: { readonly columns: number; readonly rows: number; readonly heights: string }) {
  const corners = (columns + 1) * (rows + 1)
  const bytes = Result.getOrUndefined(Base64.decode(heights))
  if (bytes?.byteLength !== 4 * corners) return `Expected ${corners} heights as base64 of f32`
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let i = 0; i < corners; i++) {
    if (Math.abs(view.getFloat32(4 * i, true)) <= farthest) continue
    return `Expected a height within ${farthest} m in column ${i % (columns + 1)}, row ${Math.floor(i / (columns + 1))}`
  }
  return
}

const heightfieldSchema = Schema.Struct({ kind: Schema.Literal("heightfield"), ...grid, heights: Schema.String })
  .check(Schema.makeFilter(fits), Schema.makeFilter(filled))
/**
 * Ground with hills, for `Body.fixed`. It is plain data: `heights` holds a little-endian f32 for every corner as base64,
 * one row after the other from the smallest Z, each from the smallest X.
 */
export type Heightfield = typeof heightfieldSchema.Type

/** Every shape a body can have. Queries, moving bodies and compounds take fewer, see `schema`. */
export const fixedSchema = Schema.Union([...primitive.members, compoundSchema, heightfieldSchema])

const check = Schema.decodeUnknownSync(primitive)
const checkParts = Schema.decodeUnknownSync(compoundSchema, { onExcessProperty: "error" })
const checkGrid = Schema.decodeUnknownSync(Schema.Struct(grid).check(Schema.makeFilter(fits)), { onExcessProperty: "error" })
const checkHeightfield = Schema.decodeUnknownSync(heightfieldSchema)

export const sphere = (radius: number): Primitive => freeze(check({ kind: "sphere", radius }))
/** Full dimensions along X, Y and Z, in metres. */
export const box = (width: number, height: number, depth: number): Primitive =>
  freeze(check({ kind: "box", width, height, depth }))
/** Length is the straight section along local Y between the rounded ends. */
export const capsule = (length: number, radius: number): Primitive => freeze(check({ kind: "capsule", length, radius }))
export const cylinder = (height: number, radius: number): Primitive => freeze(check({ kind: "cylinder", height, radius }))
export const cone = (height: number, radius: number): Primitive => freeze(check({ kind: "cone", height, radius }))

/** Primitive parts in body-local space. All parts share one material and contact identity. */
export const compound = (parts: readonly Part[]): Shape => freeze(checkParts({ kind: "compound", parts }))

export interface HeightfieldOptions {
  /** Full size along X, in metres. */
  readonly width: number
  /** Full size along Z, in metres. */
  readonly depth: number
  /** Number of cells along X. */
  readonly columns: number
  /** Number of cells along Z. */
  readonly rows: number
  /** The height in metres at a corner of a cell, asked once for each. Its position is local to the body. */
  readonly height: (x: number, z: number) => number
}

/**
 * Ground with hills: a grid of heights around the origin of its body. Only `Body.fixed` takes it, and not as a sensor.
 *
 * A cell is two triangles, which meet on the line from its corner with the smallest X and the largest Z to the one with
 * the largest X and the smallest Z. Cells about as large as the bodies on them, or larger, work best. Use one field and
 * not several side by side, because bodies bump over the seam.
 *
 * The ground is a surface without an inside. It holds up what comes from above, and a body that starts below it falls.
 * Anything very thin now and then falls through even after a short drop, a cone when it hits fast, and a box or a
 * cylinder when it hits very fast. `ccd` does not change that, but more `substeps` make it rare for thin things. Spheres
 * and capsules hold best. `point` never finds the ground, and of the sensors only one with a sphere does.
 *
 * There can be up to 65,536 cells. Every tick saves them all, and a player who joins an online match receives them. With
 * ten bodies on the ground, 200 by 200 cells fit through a WebSocket and 90 by 90 through WebRTC.
 *
 * Calculate heights with `arcadekit/math` and not with `Math.sin`, which can differ between two browsers.
 *
 * @example
 * ```ts
 * import { Scalar } from "arcadekit/math"
 * import { Body, Shape } from "arcadekit/physics/3d"
 *
 * const hills = Shape.heightfield({
 *   width: 64, depth: 64, columns: 64, rows: 64,
 *   height: (x, z) => 2 * Scalar.sin(x / 6) + Scalar.cos(z / 9)
 * })
 * export const ground = Body.at(Body.fixed({ shape: hills }), { x: 0, y: 0, z: 0 })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function heightfield({ height, ...size }: HeightfieldOptions): Heightfield {
  const { width, depth, columns, rows } = checkGrid(size)
  const view = new DataView(new ArrayBuffer(4 * (columns + 1) * (rows + 1)))
  let offset = 0
  for (let row = 0; row <= rows; row++) {
    const z = row * depth / rows - depth / 2
    for (let column = 0; column <= columns; column++, offset += 4) {
      view.setFloat32(offset, height(column * width / columns - width / 2, z), true)
    }
  }
  const heights = Base64.encode(new Uint8Array(view.buffer))
  return freeze(checkHeightfield({ kind: "heightfield", width, depth, columns, rows, heights }))
}
