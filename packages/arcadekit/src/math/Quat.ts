import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as drive from "./accelerate.js"
import * as follow from "./follow.js"
import { binary, finite, magnitude, unit } from "./internal.js"
import { atan2, sin, sinCos } from "./angles.js"
import * as Scalar from "./Scalar.js"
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

/**
 * How something is turned, as three angles in radians. All three are 0 for one that looks along -z with its top along +y, as
 * a camera does.
 */
export interface Euler {
  /** Around the up of the world. More of it turns to the left. */
  readonly yaw: number
  /** More of it looks up. */
  readonly pitch: number
  /** Around the way that it looks. More of it leans to the left. */
  readonly roll: number
}

/** First yaw, then pitch, then roll, each around the axes as the one before left them. An angle that is left out is 0. */
export function fromEuler({ yaw = 0, pitch = 0, roll = 0 }: Partial<Euler>): Quat {
  const [sy, cy] = sinCos(yaw / 2), [sp, cp] = sinCos(pitch / 2), [sr, cr] = sinCos(roll / 2)
  return make(
    cy * sp * cr + sy * cp * sr, sy * cp * cr - cy * sp * sr,
    cy * cp * sr - sy * sp * cr, cy * cp * cr + sy * sp * sr
  )
}

/**
 * The angles that `fromEuler` makes this rotation of. `yaw` and `roll` are from -π up to π, and `pitch` is from -π/2 to π/2.
 *
 * What looks straight up or down has no yaw and roll of its own, only both together. Then `roll` is 0.
 *
 * @example
 * ```ts
 * import { Quat, Scalar } from "arcadekit/math"
 *
 * export const compass = (rotation: Quat.Quat) => Scalar.degrees(Quat.toEuler(rotation).yaw)
 * ```
 *
 * @category Turning
 * @since 1.0.0-alpha.3
 */
export function toEuler(rotation: Quat): Euler {
  const { x, y, z, w } = normalize(rotation)
  // How far it is from straight down and from straight up. An arc sine would lose half of the digits there.
  const offDown = magnitude(w + x, y - z), offUp = magnitude(w - x, y + z)
  const halfDifference = atan2(y - z, w + x), halfSum = atan2(y + z, w - x), pole = 1e-12
  const [yaw, roll] = offUp < pole ? [2 * halfDifference, 0] : offDown < pole ? [2 * halfSum, 0] : [halfSum + halfDifference, halfSum - halfDifference]
  return Object.freeze({
    yaw: Scalar.angleDelta(0, yaw), roll: Scalar.angleDelta(0, roll),
    pitch: Scalar.clamp(2 * atan2(offDown - offUp, offDown + offUp), -Math.PI / 2, Math.PI / 2)
  })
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

/** Where something points. A `Quat` is not one, so nobody passes a rotation as the direction to look along. */
type Direction = Vec3.Vec3 & { readonly w?: never }

/**
 * The shortest turn that takes one direction to another. How long they are does not matter. A direction of 0 has nothing to
 * turn, so it gives `identity`.
 *
 * Every turn between opposite directions is half a circle. This one goes around the axis that is nearest to +y, so what
 * stands upright still does. For a direction along y it goes around x.
 */
export const fromTo = binary((from: Direction, to: Direction): Quat => {
  const a = Vec3.normalize(from), b = Vec3.normalize(to)
  if (a === Vec3.zero || b === Vec3.zero) return identity
  // This has all of its digits also when they are nearly opposite, where 1 + dot(a, b) has none left.
  const between = Vec3.add(a, b), w = Vec3.lengthSquared(between) / 2
  if (w < 1e-28) {
    const side = Vec3.normalize(Vec3.cross(Vec3.unitY, a)), { x, y, z } = Vec3.cross(a, side === Vec3.zero ? Vec3.unitZ : side)
    return make(x, y, z, 0)
  }
  const { x, y, z } = Vec3.cross(a, between)
  return make(x, y, z, w)
})

const ahead = Vec3.make(0, 0, -1)
/**
 * The rotation that looks along a direction, with its top as near to `up` as that allows. Like a camera and `Audio.ears3D`
 * it looks along -z, with x to the right. A model that looks along +z, as glTF says, is turned by the opposite direction.
 *
 * There is none for a direction of 0, such as to a target that has been reached. Say what counts then, mostly the rotation
 * that it has.
 *
 * When it looks along `up`, or `up` is 0, that says nothing about its side. Then the +y of the world is up. What looks
 * straight up or down the world keeps x at its right.
 *
 * @example
 * ```ts
 * import { Option } from "effect"
 * import { Quat, Vec3 } from "arcadekit/math"
 *
 * export const aim = (rotation: Quat.Quat, from: Vec3.Vec3, to: Vec3.Vec3) =>
 *   Option.getOrElse(Quat.lookRotation(Vec3.subtract(to, from)), () => rotation)
 * ```
 *
 * @category Turning
 * @since 1.0.0-alpha.3
 */
export function lookRotation(direction: Direction, up: Direction = Vec3.unitY): Option.Option<Quat> {
  const tops = [Vec3.normalize(up), Vec3.unitY]
  if (Vec3.normalize(direction) === Vec3.zero) return Option.none()
  const turn = fromTo(ahead, direction), back = inverse(turn)
  for (const top of tops) {
    const { x, y } = rotate(back, top), side = magnitude(x, y)
    if (side < 1e-6) continue
    // Both are the same lean. This is the one that does not subtract, so no digits are lost.
    const lean = y < 0 ? make(0, 0, side - y, -x) : make(0, 0, -x, side + y)
    const { x: i, y: j, z: k, w } = multiply(turn, lean)
    return Option.some(w < 0 ? make(-i, -j, -k, -w) : make(i, j, k, w))
  }
  return Option.some(turn)
}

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

/** How far apart two rotations are, in radians: the angle of the shortest turn between them, from 0 to π. */
export const angleBetween = binary((from: Quat, to: Quat): number => {
  const a = normalize(from), b = normalize(to)
  const less = magnitude(a.x - b.x, a.y - b.y, a.z - b.z, a.w - b.w), more = magnitude(a.x + b.x, a.y + b.y, a.z + b.z, a.w + b.w)
  // The arc cosine of their product would lose half of the digits of a small angle.
  return Math.min(Math.PI, 4 * atan2(Math.min(less, more), Math.max(less, more)))
})
/**
 * Turn `by` radians nearer to a rotation, the short way, and never past it. For an even rate `by` is `rate * dt`. `Infinity`
 * arrives at once. From exactly half a turn away it can go either way round, and it is the same one on every machine.
 *
 * @example
 * ```ts
 * import { Option } from "effect"
 * import { Quat, Scalar, Vec3 } from "arcadekit/math"
 *
 * export const steer = (rotation: Quat.Quat, to: Vec3.Vec3, dt: number) =>
 *   Quat.rotateTowards(rotation, Option.getOrElse(Quat.lookRotation(to), () => rotation), Scalar.radians(90) * dt)
 * ```
 *
 * @category Moving
 * @since 1.0.0-alpha.3
 */
export function rotateTowards(value: Quat, target: Quat, by: number): Quat {
  const way = delta(value, target), far = angleBetween(value, target), part = drive.part(far, by)
  if (part === 0) return value
  // Every step rounds, so without `close` a turn in small steps would take a tick more.
  const next = part === 1 || follow.close(far - by, 0) ? space.goal(value, way, target) : space.place(value, space.sum(way, part, space.zero, 0), value)
  return space.same(next, value) ? value : next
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
