import * as Schema from "effect/Schema"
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
