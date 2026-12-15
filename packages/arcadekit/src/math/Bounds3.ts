import * as Schema from "effect/Schema"
import { binary } from "./internal.js"
import * as Mat4 from "./Mat4.js"
import * as Vec3 from "./Vec3.js"

const ordered = (min: Vec3.Vec3, max: Vec3.Vec3) => min.x <= max.x && min.y <= max.y && min.z <= max.z
export const schema = Schema.Struct({ min: Vec3.schema, max: Vec3.schema })
  .check(Schema.makeFilter(box => ordered(box.min, box.max)))
export type Bounds3 = typeof schema.Type

/** A closed, axis-aligned box. Degenerate boxes are valid points or lower-dimensional regions. */
export function make(min: Vec3.Vec3, max: Vec3.Vec3): Bounds3 {
  if (!ordered(min, max)) throw new RangeError("Inverted bounds")
  return Object.freeze({
    min: Vec3.make(min.x, min.y, min.z),
    max: Vec3.make(max.x, max.y, max.z)
  })
}

export const point = (v: Vec3.Vec3) => make(v, v)

/** Size holds the full dimensions of the box. */
export function fromCenter(center: Vec3.Vec3, size: Vec3.Vec3) {
  const half = Vec3.scale(size, 0.5)
  return make(Vec3.subtract(center, half), Vec3.add(center, half))
}

export const center = (box: Bounds3) => Vec3.lerp(box.min, box.max, 0.5)
export const size = (box: Bounds3) => Vec3.subtract(box.max, box.min)
export const contains = binary((box: Bounds3, v: Vec3.Vec3) =>
  box.min.x <= v.x && v.x <= box.max.x &&
  box.min.y <= v.y && v.y <= box.max.y &&
  box.min.z <= v.z && v.z <= box.max.z)
export const intersects = binary((a: Bounds3, b: Bounds3) =>
  a.min.x <= b.max.x && b.min.x <= a.max.x &&
  a.min.y <= b.max.y && b.min.y <= a.max.y &&
  a.min.z <= b.max.z && b.min.z <= a.max.z)
export const union = binary((a: Bounds3, b: Bounds3) => make(
  Vec3.make(Math.min(a.min.x, b.min.x), Math.min(a.min.y, b.min.y), Math.min(a.min.z, b.min.z)),
  Vec3.make(Math.max(a.max.x, b.max.x), Math.max(a.max.y, b.max.y), Math.max(a.max.z, b.max.z))
))
export const closest = binary((box: Bounds3, v: Vec3.Vec3) => Vec3.make(
  Math.max(box.min.x, Math.min(v.x, box.max.x)),
  Math.max(box.min.y, Math.min(v.y, box.max.y)),
  Math.max(box.min.z, Math.min(v.z, box.max.z))
))
export const distance = binary((box: Bounds3, v: Vec3.Vec3) => Vec3.distance(v, closest(box, v)))

/** Exact enclosing box for an affine transform, including shear and reflected axes. */
export const transform = binary((box: Bounds3, m: Mat4.Mat4) => {
  if (!Mat4.isAffine(m)) throw new RangeError("Expected an affine transform")
  const x = (low: boolean) =>
    m[0] * ((m[0] >= 0) === low ? box.min.x : box.max.x) +
    m[4] * ((m[4] >= 0) === low ? box.min.y : box.max.y) +
    m[8] * ((m[8] >= 0) === low ? box.min.z : box.max.z) + m[12]
  const y = (low: boolean) =>
    m[1] * ((m[1] >= 0) === low ? box.min.x : box.max.x) +
    m[5] * ((m[5] >= 0) === low ? box.min.y : box.max.y) +
    m[9] * ((m[9] >= 0) === low ? box.min.z : box.max.z) + m[13]
  const z = (low: boolean) =>
    m[2] * ((m[2] >= 0) === low ? box.min.x : box.max.x) +
    m[6] * ((m[6] >= 0) === low ? box.min.y : box.max.y) +
    m[10] * ((m[10] >= 0) === low ? box.min.z : box.max.z) + m[14]
  return make(Vec3.make(x(true), y(true), z(true)), Vec3.make(x(false), y(false), z(false)))
})
