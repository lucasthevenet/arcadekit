import * as Schema from "effect/Schema"
import * as follow from "./follow.js"
import { binary, finite, magnitude, unit } from "./internal.js"
import * as Scalar from "./Scalar.js"

export const schema = Schema.Struct({ x: Schema.Finite, y: Schema.Finite, z: Schema.Finite })
export type Vec3 = typeof schema.Type
export const make = (x: number, y: number, z: number): Vec3 =>
  Object.freeze({ x: finite(x), y: finite(y), z: finite(z) })

export const zero = make(0, 0, 0)
export const one = make(1, 1, 1)
export const unitX = make(1, 0, 0)
export const unitY = make(0, 1, 0)
export const unitZ = make(0, 0, 1)

export const fromTuple = (v: readonly [number, number, number]) => make(...v)
export const toTuple = (v: Vec3) => Object.freeze([v.x, v.y, v.z] as const)

export const add = binary((a: Vec3, b: Vec3) => make(a.x + b.x, a.y + b.y, a.z + b.z))
export const subtract = binary((a: Vec3, b: Vec3) => make(a.x - b.x, a.y - b.y, a.z - b.z))
export const multiply = binary((a: Vec3, b: Vec3) => make(a.x * b.x, a.y * b.y, a.z * b.z))
export const scale = binary((v: Vec3, k: number) => make(v.x * k, v.y * k, v.z * k))
export const dot = binary((a: Vec3, b: Vec3) => finite(a.x * b.x + a.y * b.y + a.z * b.z))
export const cross = binary((a: Vec3, b: Vec3) =>
  make(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x))

export const lengthSquared = (v: Vec3) => dot(v, v)
export const length = (v: Vec3) => finite(magnitude(v.x, v.y, v.z))
export const distance = binary((a: Vec3, b: Vec3) => finite(magnitude(a.x - b.x, a.y - b.y, a.z - b.z)))

/** A zero vector stays zero. */
export function normalize(v: Vec3): Vec3 {
  const result = unit(v.x, v.y, v.z)
  return result ? make(result[0], result[1], result[2]) : zero
}

export const lerp = (a: Vec3, b: Vec3, t: number) =>
  make(Scalar.lerp(a.x, b.x, t), Scalar.lerp(a.y, b.y, t), Scalar.lerp(a.z, b.z, t))

/** A value and how fast it changes, in units per second. It is plain data, so `Node.state` can hold it. */
export interface Motion { readonly value: Vec3; readonly velocity: Vec3 }

const same = (a: Vec3, b: Vec3) => a.x === b.x && a.y === b.y && a.z === b.z
const space: follow.Space<Vec3, Vec3> = {
  delta: (from, to) => subtract(to, from),
  went(was, target) {
    const went = subtract(target, was)
    return same(went, zero) ? undefined : went
  },
  sum: (a, i, b, j, c = zero, k = 0) =>
    make(a.x * i + b.x * j + c.x * k, a.y * i + b.y * j + c.y * k, a.z * i + b.z * j + c.z * k),
  goal: (_, __, target) => make(target.x, target.y, target.z), place: add,
  near: (offset, goal) => follow.close(offset.x, goal.x) && follow.close(offset.y, goal.y) && follow.close(offset.z, goal.z),
  same, still: velocity => same(make(velocity.x, velocity.y, velocity.z), zero), zero
}

/** Go after a target for `dt` seconds. `time` and `was` are those of `Scalar.damp`. */
export const damp = (value: Vec3, target: Vec3, time: number, dt: number, was?: Vec3): Vec3 =>
  follow.damp(space, value, target, time, dt, was)
/** Go after a target, and set off gently too. `time` and `was` are those of `Scalar.damp`. */
export const smoothDamp = (state: Motion, target: Vec3, time: number, dt: number, was?: Vec3): Motion =>
  follow.smoothDamp(space, state, target, time, dt, was)
/** Go after a target as something on a spring does. `was` is that of `Scalar.damp`. */
export const spring = (state: Motion, target: Vec3, spring: Scalar.Spring, dt: number, was?: Vec3): Motion =>
  follow.swing(space, state, target, spring, dt, was)
