import * as Schema from "effect/Schema"
import * as follow from "./follow.js"
import { binary, finite, magnitude, unit } from "./internal.js"
import { atan2, sin, sinCos } from "./angles.js"
import type * as Scalar from "./Scalar.js"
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

/** An axis of the world, as long as the angle in radians. A `Quat` is not one, so nobody passes a rotation as a velocity. */
type Turn = Vec3.Vec3 & { readonly w?: never }
/** A rotation and how fast it turns: an axis of the world, as long as radians per second. `Node.state` can hold it. */
export interface Motion { readonly value: Quat; readonly velocity: Turn }

/** The short way round. */
function turnOf({ x, y, z, w }: Quat): Turn {
  const sine = Math.sqrt(x * x + y * y + z * z), side = w < 0 ? -1 : 1
  // For a small angle, sin(angle / 2) is angle / 2 to the last bit.
  const k = side * (sine < 1e-8 ? 2 : 2 * atan2(sine, side * w) / sine)
  return Vec3.make(x * k, y * k, z * k)
}
function rotationOf(turn: Turn): Quat {
  const angle = Vec3.length(turn)
  if (angle < 1e-8) return make(turn.x / 2, turn.y / 2, turn.z / 2, 1)
  const [s, c] = sinCos(angle / 2), k = s / angle
  return make(turn.x * k, turn.y * k, turn.z * k, c)
}
/** The same rotation has two signs. Keep the one of the value, for whoever mixes the four numbers. */
const signed = (q: Quat, by: Quat) =>
  q.x * by.x + q.y * by.y + q.z * by.z + q.w * by.w < 0 ? make(-q.x, -q.y, -q.z, -q.w) : q
const delta = (from: Quat, to: Quat) => turnOf(multiply(to, inverse(from)))
const still = (velocity: Turn) => Vec3.length(velocity) === 0
const space: follow.Space<Quat, Turn> = {
  delta, still, zero: Vec3.zero,
  went(was, target, way) {
    const went = delta(was, target)
    // As for an angle. The target came past the far side, so the short ways do not agree.
    return still(went) || Vec3.distance(way, went) > Math.PI ? undefined : went
  },
  sum: (a, i, b, j, c = Vec3.zero, k = 0) =>
    Vec3.make(a.x * i + b.x * j + c.x * k, a.y * i + b.y * j + c.y * k, a.z * i + b.z * j + c.z * k),
  goal: (value, _, target) => signed(normalize(target), value),
  place: (goal, offset, value) => signed(multiply(rotationOf(offset), goal), value),
  near: ({ x, y, z }) => follow.close(x, 1) && follow.close(y, 1) && follow.close(z, 1),
  same: (a, b) => a.x === b.x && a.y === b.y && a.z === b.z && a.w === b.w
}

/** Turn to a rotation for `dt` seconds, the short way. `time` and `was` are those of `Scalar.damp`. */
export const damp = (value: Quat, target: Quat, time: number, dt: number, was?: Quat): Quat =>
  follow.damp(space, value, target, time, dt, was)
/** Turn to a rotation the short way, and set off gently too. `time` and `was` are those of `Scalar.damp`. */
export const smoothDamp = (state: Motion, target: Quat, time: number, dt: number, was?: Quat): Motion =>
  follow.smoothDamp(space, state, target, time, dt, was)
/** Turn to a rotation the short way, as something on a spring does. `was` is that of `Scalar.damp`. */
export const spring = (state: Motion, target: Quat, spring: Scalar.Spring, dt: number, was?: Quat): Motion =>
  follow.swing(space, state, target, spring, dt, was)
