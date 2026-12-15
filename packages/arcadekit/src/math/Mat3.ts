import * as Schema from "effect/Schema"
import { binary } from "./internal.js"
import { sinCos } from "./angles.js"
import * as Matrix from "./matrix.js"
import * as Vec2 from "./Vec2.js"

const f = Schema.Finite
export const schema = Schema.Tuple([f, f, f, f, f, f, f, f, f])
export type Mat3 = typeof schema.Type

export const make = (...columns: [...Mat3]): Mat3 => Matrix.matrix(3, columns)
export const identity = make(
  1, 0, 0,
  0, 1, 0,
  0, 0, 1
)

/** Apply scale, rotation, then translation to a column vector. */
export function compose(position: Vec2.Vec2, angle = 0, scale: Vec2.Vec2 = Vec2.one): Mat3 {
  const [s, c] = sinCos(angle)
  return make(
    c * scale.x, s * scale.x, 0,
    -s * scale.y, c * scale.y, 0,
    position.x, position.y, 1
  )
}

export const translation = (v: Vec2.Vec2) => compose(v)
export const rotation = (angle: number) => compose(Vec2.zero, angle)
export const scaling = (v: Vec2.Vec2) => compose(Vec2.zero, 0, v)
export const multiply = binary((a: Mat3, b: Mat3) => Matrix.product(3, a, b))
export const transpose = (m: Mat3) => Matrix.transpose(3, m)
export const inverse = (m: Mat3) => Matrix.inverse(3, m)
export const isAffine = (m: Mat3) => m[2] === 0 && m[5] === 0 && m[8] === 1
export const position = (m: Mat3) => Vec2.make(m[6], m[7])

export const transformPoint = binary((m: Mat3, v: Vec2.Vec2) => {
  const w = m[2] * v.x + m[5] * v.y + m[8]
  if (!Number.isFinite(w) || w === 0) throw new RangeError("Point at infinity")
  return Vec2.make(
    (m[0] * v.x + m[3] * v.y + m[6]) / w,
    (m[1] * v.x + m[4] * v.y + m[7]) / w
  )
})

/** Apply the linear part only, preserving the effect of scale on length. */
export const transformDirection = binary((m: Mat3, v: Vec2.Vec2) => Vec2.make(
  m[0] * v.x + m[3] * v.y,
  m[1] * v.x + m[4] * v.y
))
