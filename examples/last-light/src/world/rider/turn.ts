import { add, cross, dot, scale, unit, type Vec } from "../mesh.ts"

/** A turn in space as a unit quaternion: x, y, z, w. */
export type Turn = readonly [number, number, number, number]
export const still: Turn = [0, 0, 0, 1]

/** `b` first, then `a`. */
export const after = (a: Turn, b: Turn): Turn => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
]
export const undo = (q: Turn): Turn => [-q[0], -q[1], -q[2], q[3]]
const whole = (q: Turn): Turn => {
  const n = 1 / (Math.hypot(...q) || 1)
  return [q[0] * n, q[1] * n, q[2] * n, q[3] * n]
}

export function turned(q: Turn, v: Vec): Vec {
  const axis: Vec = [q[0], q[1], q[2]]
  const t = scale(cross(axis, v), 2)
  return add(add(v, scale(t, q[3])), cross(axis, t))
}

export function around(axis: Vec, angle: number): Turn {
  const s = Math.sin(angle / 2)
  const n = unit(axis)
  return [n[0] * s, n[1] * s, n[2] * s, Math.cos(angle / 2)]
}

/** Halfway points on the short way from one turn to another. */
export function blend(a: Turn, b: Turn, t: number): Turn {
  const sign = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1
  return whole(a.map((n, i) => n * (1 - t) + b[i]! * sign * t) as unknown as Turn)
}

/**
 * How a body part faces, seen by a rider who looks along -Z: `yaw` to the right, `pitch` forward, `roll` towards the
 * right shoulder, in radians.
 */
export const facing = (yaw: number, pitch: number, roll: number): Turn =>
  after(around([0, 1, 0], -yaw), after(around([1, 0, 0], -pitch), around([0, 0, 1], -roll)))

/** The turn that brings one pair of right-angled directions onto another. */
export function align(a0: Vec, b0: Vec, a1: Vec, b1: Vec): Turn {
  const [c0, c1] = [cross(a0, b0), cross(a1, b1)]
  // Rows of the matrix a1 a0' + b1 b0' + c1 c0'.
  const m = (r: number, c: number) => a1[r]! * a0[c]! + b1[r]! * b0[c]! + c1[r]! * c0[c]!
  const [xx, yy, zz] = [m(0, 0), m(1, 1), m(2, 2)]
  const trace = xx + yy + zz
  if (trace > 0) return whole([m(2, 1) - m(1, 2), m(0, 2) - m(2, 0), m(1, 0) - m(0, 1), trace + 1])
  if (xx > yy && xx > zz) return whole([1 + xx - yy - zz, m(0, 1) + m(1, 0), m(0, 2) + m(2, 0), m(2, 1) - m(1, 2)])
  if (yy > zz) return whole([m(0, 1) + m(1, 0), 1 + yy - xx - zz, m(1, 2) + m(2, 1), m(0, 2) - m(2, 0)])
  return whole([m(0, 2) + m(2, 0), m(1, 2) + m(2, 1), 1 + zz - xx - yy, m(1, 0) - m(0, 1)])
}

/** The part of a direction that stands at right angles to `axis`. */
export const beside = (v: Vec, axis: Vec): Vec => unit(add(v, scale(axis, -dot(v, axis))))

/** The least turn that brings one direction onto another. */
export function swing(a: Vec, b: Vec): Turn {
  const c = cross(a, b)
  const w = 1 + dot(a, b)
  return w < 1e-5 ? around(beside([0.3, 1, 0.2], a), Math.PI) : whole([c[0], c[1], c[2], w])
}

/** The part of a turn that goes around an axis, without the part that tips it. */
export function twist(q: Turn, axis: Vec): Turn {
  const along = q[0] * axis[0] + q[1] * axis[1] + q[2] * axis[2]
  return whole([axis[0] * along, axis[1] * along, axis[2] * along, q[3]])
}
