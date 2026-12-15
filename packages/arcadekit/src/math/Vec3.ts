import * as Schema from "effect/Schema"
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
