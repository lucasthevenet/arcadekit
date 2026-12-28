import * as Schema from "effect/Schema"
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
