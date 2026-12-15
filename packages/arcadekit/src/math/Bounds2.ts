import * as Schema from "effect/Schema"
import { binary } from "./internal.js"
import * as Mat3 from "./Mat3.js"
import * as Vec2 from "./Vec2.js"

const ordered = (min: Vec2.Vec2, max: Vec2.Vec2) => min.x <= max.x && min.y <= max.y
export const schema = Schema.Struct({ min: Vec2.schema, max: Vec2.schema })
  .check(Schema.makeFilter(box => ordered(box.min, box.max)))
export type Bounds2 = typeof schema.Type

/** A closed, axis-aligned box. Degenerate boxes are valid points or lower-dimensional regions. */
export function make(min: Vec2.Vec2, max: Vec2.Vec2): Bounds2 {
  if (!ordered(min, max)) throw new RangeError("Inverted bounds")
  return Object.freeze({
    min: Vec2.make(min.x, min.y),
    max: Vec2.make(max.x, max.y)
  })
}

export const point = (v: Vec2.Vec2) => make(v, v)

/** Size holds the full dimensions of the box. */
export function fromCenter(center: Vec2.Vec2, size: Vec2.Vec2) {
  const half = Vec2.scale(size, 0.5)
  return make(Vec2.subtract(center, half), Vec2.add(center, half))
}

export const center = (box: Bounds2) => Vec2.lerp(box.min, box.max, 0.5)
export const size = (box: Bounds2) => Vec2.subtract(box.max, box.min)
export const contains = binary((box: Bounds2, v: Vec2.Vec2) =>
  box.min.x <= v.x && v.x <= box.max.x &&
  box.min.y <= v.y && v.y <= box.max.y)
export const intersects = binary((a: Bounds2, b: Bounds2) =>
  a.min.x <= b.max.x && b.min.x <= a.max.x &&
  a.min.y <= b.max.y && b.min.y <= a.max.y)
export const union = binary((a: Bounds2, b: Bounds2) => make(
  Vec2.make(Math.min(a.min.x, b.min.x), Math.min(a.min.y, b.min.y)),
  Vec2.make(Math.max(a.max.x, b.max.x), Math.max(a.max.y, b.max.y))
))
export const closest = binary((box: Bounds2, v: Vec2.Vec2) => Vec2.make(
  Math.max(box.min.x, Math.min(v.x, box.max.x)),
  Math.max(box.min.y, Math.min(v.y, box.max.y))
))
export const distance = binary((box: Bounds2, v: Vec2.Vec2) => Vec2.distance(v, closest(box, v)))

/** Exact enclosing box for an affine transform, including shear and reflected axes. */
export const transform = binary((box: Bounds2, m: Mat3.Mat3) => {
  if (!Mat3.isAffine(m)) throw new RangeError("Expected an affine transform")
  const x = (low: boolean) =>
    m[0] * ((m[0] >= 0) === low ? box.min.x : box.max.x) +
    m[3] * ((m[3] >= 0) === low ? box.min.y : box.max.y) + m[6]
  const y = (low: boolean) =>
    m[1] * ((m[1] >= 0) === low ? box.min.x : box.max.x) +
    m[4] * ((m[4] >= 0) === low ? box.min.y : box.max.y) + m[7]
  return make(Vec2.make(x(true), y(true)), Vec2.make(x(false), y(false)))
})
