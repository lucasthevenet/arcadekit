import * as Schema from "effect/Schema"
import { binary, finite, magnitude, unit } from "./internal.js"
import { atan2, sin, sinCos } from "./angles.js"
import * as Vec3 from "./Vec3.js"

/** Unit quaternions. The scalar component comes last, as in glTF and Three.js. */
export const schema = Schema.Struct({
  x: Schema.Finite, y: Schema.Finite, z: Schema.Finite, w: Schema.Finite
}).check(Schema.makeFilter(q => Math.abs(magnitude(q.x, q.y, q.z, q.w) - 1) <= 1e-6))
export type Quat = typeof schema.Type

export function make(x: number, y: number, z: number, w: number): Quat {
  const q = unit(x, y, z, w)
  if (!q) throw new RangeError("A rotation requires a nonzero quaternion")
  return Object.freeze({ x: finite(q[0]), y: finite(q[1]), z: finite(q[2]), w: finite(q[3]) })
}

export const identity = make(0, 0, 0, 1)
export const normalize = (q: Quat) => make(q.x, q.y, q.z, q.w)
export const inverse = (q: Quat) => make(-q.x, -q.y, -q.z, q.w)
export const toTuple = (q: Quat) => Object.freeze([q.x, q.y, q.z, q.w] as const)

export function fromAxisAngle(axis: Vec3.Vec3, angle: number) {
  const v = Vec3.normalize(axis)
  if (v === Vec3.zero) throw new RangeError("Expected a nonzero rotation axis")
  const [s, c] = sinCos(angle / 2)
  return make(v.x * s, v.y * s, v.z * s, c)
}

/** Intrinsic XYZ angles in radians. */
export function fromEuler({ x, y, z }: Vec3.Vec3) {
  const [sx, cx] = sinCos(x / 2), [sy, cy] = sinCos(y / 2), [sz, cz] = sinCos(z / 2)
  return make(
    sx * cy * cz + cx * sy * sz, cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz, cx * cy * cz - sx * sy * sz
  )
}

/** The right operand acts first. */
export const multiply = binary((a: Quat, b: Quat) => make(
  a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z
))

export const rotate = binary((rotation: Quat, v: Vec3.Vec3) => {
  const q = normalize(rotation)
  const t = Vec3.scale(Vec3.cross(q, v), 2)
  return Vec3.add(v, Vec3.add(Vec3.scale(t, q.w), Vec3.cross(q, t)))
})

/** Follow the shortest arc, including when the same rotation has opposite signs. */
export function slerp(start: Quat, end: Quat, t: number) {
  const a = normalize(start), b = normalize(end)
  const dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w
  const cos = Math.abs(dot)
  let left = 1 - t, right = t
  if (cos < 0.9995) {
    const scale = Math.sqrt(1 - cos * cos)
    const angle = atan2(scale, cos)
    left = sin(left * angle) / scale
    right = sin(right * angle) / scale
  }
  if (dot < 0) right = -right
  return make(a.x * left + b.x * right, a.y * left + b.y * right, a.z * left + b.z * right, a.w * left + b.w * right)
}
