import * as Schema from "effect/Schema"
import { freeze } from "../../internal/data.js"
import type * as Vec2 from "../../math/Vec2.js"
import { fault } from "../internal/outline.js"

const length = Schema.Finite.check(Schema.makeFilter(n => Math.fround(n) > 0 && Number.isFinite(Math.fround(n))))
const scalar = Schema.Finite.check(Schema.makeFilter(n => Number.isFinite(Math.fround(n))))
export const schema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("circle"), radius: length }),
  Schema.Struct({ kind: Schema.Literal("box"), width: length, height: length }),
  Schema.Struct({ kind: Schema.Literal("capsule"), length, radius: length }),
  Schema.Struct({
    kind: Schema.Literal("polygon"),
    points: Schema.Array(Schema.Struct({ x: scalar, y: scalar })).check(Schema.makeFilter(fault))
  })
])
export type Shape = typeof schema.Type

const check = Schema.decodeUnknownSync(schema)
export const circle = (radius: number): Shape => Object.freeze(check({ kind: "circle", radius }))
/** Full width and height in metres. */
export const box = (width: number, height: number): Shape => Object.freeze(check({ kind: "box", width, height }))
/** A vertical capsule. Length is the straight section between the semicircular ends. */
export const capsule = (length: number, radius: number): Shape => Object.freeze(check({ kind: "capsule", length, radius }))
/**
 * A solid with this outline, in metres from the place of the body. The points go around it either way, and the last one is
 * not the first one again. It may have notches, but it may not cross or touch itself. It has 3 to 1,024 points.
 *
 * @example
 * ```ts
 * import { Body, Shape } from "arcadekit/physics/2d"
 *
 * export const slope = Body.fixed({ shape: Shape.polygon([{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 2 }]) })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const polygon = (points: readonly Vec2.Vec2[]): Shape => freeze(check({ kind: "polygon", points }))
