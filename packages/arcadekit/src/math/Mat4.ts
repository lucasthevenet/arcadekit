import * as Schema from "effect/Schema"
import { binary } from "./internal.js"
import * as Matrix from "./matrix.js"
import * as Quat from "./Quat.js"
import * as Vec3 from "./Vec3.js"

const f = Schema.Finite
export const schema = Schema.Tuple([f, f, f, f, f, f, f, f, f, f, f, f, f, f, f, f])
export type Mat4 = typeof schema.Type

export const make = (...columns: [...Mat4]): Mat4 => Matrix.matrix(4, columns)
export const identity = make(
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1
)

/** Apply scale, rotation, then translation to a column vector. */
export function compose(position: Vec3.Vec3, rotation = Quat.identity, scale: Vec3.Vec3 = Vec3.one): Mat4 {
  const { x, y, z, w } = Quat.normalize(rotation)
  return make(
    (1 - 2 * (y * y + z * z)) * scale.x, 2 * (x * y + z * w) * scale.x, 2 * (x * z - y * w) * scale.x, 0,
    2 * (x * y - z * w) * scale.y, (1 - 2 * (x * x + z * z)) * scale.y, 2 * (y * z + x * w) * scale.y, 0,
    2 * (x * z + y * w) * scale.z, 2 * (y * z - x * w) * scale.z, (1 - 2 * (x * x + y * y)) * scale.z, 0,
    position.x, position.y, position.z, 1
  )
}

export const translation = (v: Vec3.Vec3) => compose(v)
export const rotation = (q: Quat.Quat) => compose(Vec3.zero, q)
export const scaling = (v: Vec3.Vec3) => compose(Vec3.zero, Quat.identity, v)
export const multiply = binary((a: Mat4, b: Mat4) => Matrix.product(4, a, b))
export const transpose = (m: Mat4) => Matrix.transpose(4, m)
export const inverse = (m: Mat4) => Matrix.inverse(4, m)
export const isAffine = (m: Mat4) => m[3] === 0 && m[7] === 0 && m[11] === 0 && m[15] === 1
export const position = (m: Mat4) => Vec3.make(m[12], m[13], m[14])

/** See what is before `eye`, with `target` in the middle. A camera looks along -z, with x to the right and y up. */
export function lookAt(eye: Vec3.Vec3, target: Vec3.Vec3, up: Vec3.Vec3 = Vec3.unitY): Mat4 {
  const z = Vec3.normalize(Vec3.subtract(eye, target)), x = Vec3.normalize(Vec3.cross(up, z)), y = Vec3.cross(z, x)
  if (x === Vec3.zero) throw new RangeError("A view needs a direction that up does not lie along")
  return make(
    x.x, y.x, z.x, 0,
    x.y, y.y, z.y, 0,
    x.z, y.z, z.z, 0,
    -Vec3.dot(eye, x), -Vec3.dot(eye, y), -Vec3.dot(eye, z), 1
  )
}

function lens(near: number, far: number, aspect: number, half: number) {
  if (!(near < far && Number.isFinite(near) && Number.isFinite(far))) throw new RangeError("Expected a near plane before a far one")
  if (!(aspect > 0 && half > 0 && Number.isFinite(aspect) && Number.isFinite(half))) throw new RangeError("A lens has to see something")
  return 1 / half
}

/**
 * The lens of a camera that shows what is further away smaller. `fov` is what it sees from top to bottom, in radians, and
 * `aspect` its width divided by its height. What it shows is from -1 to 1 to the right and up, and from 0 to 1 deep.
 */
export function perspective(fov: number, aspect: number, near: number, far: number): Mat4 {
  if (!(near > 0)) throw new RangeError("A perspective needs a near plane above 0")
  if (!(fov > 0 && fov < Math.PI)) throw new RangeError("Invalid vertical field of view")
  const k = lens(near, far, aspect, Math.tan(fov / 2)), depth = far / (far - near)
  return make(k / aspect, 0, 0, 0, 0, k, 0, 0, 0, 0, -depth, -1, 0, 0, -near * depth, 0)
}

/** The lens of a camera that shows everything as large, wherever it is. `height` is what it sees from top to bottom. */
export function orthographic(height: number, aspect: number, near: number, far: number): Mat4 {
  const k = lens(near, far, aspect, height / 2), depth = 1 / (far - near)
  return make(k / aspect, 0, 0, 0, 0, k, 0, 0, 0, 0, -depth, 0, 0, 0, -near * depth, 1)
}

export const transformPoint = binary((m: Mat4, v: Vec3.Vec3) => {
  const w = m[3] * v.x + m[7] * v.y + m[11] * v.z + m[15]
  if (!Number.isFinite(w) || w === 0) throw new RangeError("Point at infinity")
  return Vec3.make(
    (m[0] * v.x + m[4] * v.y + m[8] * v.z + m[12]) / w,
    (m[1] * v.x + m[5] * v.y + m[9] * v.z + m[13]) / w,
    (m[2] * v.x + m[6] * v.y + m[10] * v.z + m[14]) / w
  )
})

/** Apply the linear part only, preserving the effect of scale on length. */
export const transformDirection = binary((m: Mat4, v: Vec3.Vec3) => Vec3.make(
  m[0] * v.x + m[4] * v.y + m[8] * v.z,
  m[1] * v.x + m[5] * v.y + m[9] * v.z,
  m[2] * v.x + m[6] * v.y + m[10] * v.z
))
