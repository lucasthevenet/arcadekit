import * as Schema from "effect/Schema"
import * as drive from "./accelerate.js"
import * as follow from "./follow.js"
import { binary, finite, magnitude, unit } from "./internal.js"
import { sinCos } from "./angles.js"
import * as Scalar from "./Scalar.js"

export const schema = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
export type Vec2 = typeof schema.Type
/**
 * Create a two-dimensional vector with finite coordinates.
 *
 * @example
 * ```ts
 * import { Vec2 } from "arcadekit/math"
 *
 * const position = Vec2.make(10, 4)
 * const velocity = Vec2.make(6, -2)
 * export const next = Vec2.add(position, Vec2.scale(velocity, 0.5)) // (13, 3)
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const make = (x: number, y: number): Vec2 =>
  Object.freeze({ x: finite(x), y: finite(y) })

export const zero = make(0, 0)
export const one = make(1, 1)
export const unitX = make(1, 0)
export const unitY = make(0, 1)

export const fromTuple = (v: readonly [number, number]) => make(...v)
export const toTuple = (v: Vec2) => Object.freeze([v.x, v.y] as const)

export const add = binary((a: Vec2, b: Vec2) => make(a.x + b.x, a.y + b.y))
export const subtract = binary((a: Vec2, b: Vec2) => make(a.x - b.x, a.y - b.y))
export const multiply = binary((a: Vec2, b: Vec2) => make(a.x * b.x, a.y * b.y))
export const scale = binary((v: Vec2, k: number) => make(v.x * k, v.y * k))
export const dot = binary((a: Vec2, b: Vec2) => finite(a.x * b.x + a.y * b.y))
export const cross = binary((a: Vec2, b: Vec2) => finite(a.x * b.y - a.y * b.x))
export const perpendicular = (v: Vec2) => make(-v.y, v.x)
export const angle = (v: Vec2) => Scalar.atan2(v.y, v.x)
export function fromAngle(angle: number) {
  const [s, c] = sinCos(angle)
  return make(c, s)
}
export const rotate = binary((v: Vec2, radians: number) => {
  const [s, c] = sinCos(radians)
  return make(c * v.x - s * v.y, s * v.x + c * v.y)
})

export const lengthSquared = (v: Vec2) => dot(v, v)
export const length = (v: Vec2) => finite(magnitude(v.x, v.y))
export const distance = binary((a: Vec2, b: Vec2) => finite(magnitude(a.x - b.x, a.y - b.y)))

/** A zero vector stays zero. */
export function normalize(v: Vec2): Vec2 {
  const result = unit(v.x, v.y)
  return result ? make(result[0], result[1]) : zero
}

/** The part of a vector along `onto`, which can have any length. Along zero there is none, so it is zero. */
export const project = binary((v: Vec2, onto: Vec2) => {
  const way = normalize(onto)
  return scale(way, dot(v, way))
})
/**
 * What is left of a vector without its part along `normal`, such as a velocity that slides along a wall. The normal can have
 * any length and point to either side. One of zero leaves the vector as it is.
 */
export const projectOnPlane = binary((v: Vec2, normal: Vec2) => subtract(v, project(v, normal)))
/**
 * Bounce a vector off the surface with this normal, at the same speed. The normal is that of `projectOnPlane`. It bounces off
 * both sides, so ask for `dot(v, normal) < 0` first when a shot may be on its way out already.
 */
export const reflect = binary((v: Vec2, normal: Vec2) => {
  const along = project(v, normal)
  // Twice `along` can be too large for a number when the result is not.
  return subtract(subtract(v, along), along)
})
/**
 * The angle between two directions, from 0 to π. With the normal of a surface and your up it is the slope: 0 is a floor, π/2 a
 * wall and π a ceiling. A zero vector is at π/2 to everything, so a hit without a normal is no floor. For a turn with a
 * sign, use `Scalar.angleDelta(Vec2.angle(a), Vec2.angle(b))`.
 */
export const angleBetween = binary((a: Vec2, b: Vec2) => {
  const from = normalize(a), to = normalize(b)
  return from === zero || to === zero ? Math.PI / 2 : Scalar.atan2(Math.abs(cross(from, to)), dot(from, to))
})

export const lerp = (a: Vec2, b: Vec2, t: number) =>
  make(Scalar.lerp(a.x, b.x, t), Scalar.lerp(a.y, b.y, t))

/** A value and how fast it changes, in units per second. It is plain data, so `Node.state` can hold it. */
export interface Motion { readonly value: Vec2; readonly velocity: Vec2 }

const same = (a: Vec2, b: Vec2) => a.x === b.x && a.y === b.y
const space: follow.Space<Vec2, Vec2> = {
  delta: (from, to) => subtract(to, from),
  went(was, target) {
    const went = subtract(target, was)
    return same(went, zero) ? undefined : went
  },
  sum: (a, i, b, j, c = zero, k = 0) =>
    make(a.x * i + b.x * j + c.x * k, a.y * i + b.y * j + c.y * k),
  goal: (_, __, target) => make(target.x, target.y), place: add,
  near: (offset, goal) => follow.close(offset.x, goal.x) && follow.close(offset.y, goal.y),
  same, still: velocity => same(make(velocity.x, velocity.y), zero), zero
}

/** Go after a target for `dt` seconds. `time` and `was` are those of `Scalar.damp`. */
export const damp = (value: Vec2, target: Vec2, time: number, dt: number, was?: Vec2): Vec2 =>
  follow.damp(space, value, target, time, dt, was)
/** Go after a target, and set off gently too. `time` and `was` are those of `Scalar.damp`. */
export const smoothDamp = (state: Motion, target: Vec2, time: number, dt: number, was?: Vec2): Motion =>
  follow.smoothDamp(space, state, target, time, dt, was)
/** Go after a target as something on a spring does. `was` is that of `Scalar.damp`. */
export const spring = (state: Motion, target: Vec2, spring: Scalar.Spring, dt: number, was?: Vec2): Motion =>
  follow.swing(space, state, target, spring, dt, was)

/** Go `by` nearer to the target on a straight line, and never past it. */
export function moveTowards(value: Vec2, target: Vec2, by: number): Vec2 {
  const x = target.x - value.x, y = target.y - value.y
  const far = finite(magnitude(x, y)), part = drive.part(far, by)
  return far === 0 || part === 0 ? value : part === 1 ? make(target.x, target.y)
    : make(value.x + x * part, value.y + y * part)
}
/** The same direction, and no longer than `max`. One that is short enough comes back as it is. */
export const clampLength = binary((v: Vec2, max: number): Vec2 => {
  const k = drive.shorten(v.x, v.y, 0, max)
  return k === 1 ? v : make(v.x * k, v.y * k)
})
/**
 * The velocity after `dt` seconds of steering. `steer` says where to and how hard. A longer one than 1 counts as 1. `how` and
 * `grip` are those of `Scalar.accelerate`.
 */
export function accelerate(velocity: Vec2, steer: Vec2, how: Scalar.Handling, dt: number, grip = 1): Vec2 {
  const next = drive.space(velocity.x, velocity.y, 0, steer.x, steer.y, 0, how, dt, grip)
  return !next || next[0] === velocity.x && next[1] === velocity.y ? velocity : make(next[0], next[1])
}
