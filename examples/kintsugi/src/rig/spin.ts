import { cross, dot, normalize, scale, type Frame, type V3 } from "./math.ts"

/** Rotations as unit quaternions, for pieces that tumble freely. */
export type Quat = readonly [x: number, y: number, z: number, w: number]

export const still: Quat = [0, 0, 0, 1]

export const times = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
]
export const inverse = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]]
export const unit = (q: Quat): Quat => {
  const l = Math.hypot(...q)
  return l > 1e-9 ? [q[0] / l, q[1] / l, q[2] / l, q[3] / l] : still
}
/** Turn by the length of a vector, around it. */
export function turning(v: V3): Quat {
  const angle = Math.hypot(...v)
  if (angle < 1e-9) return still
  const s = Math.sin(angle / 2) / angle
  return [v[0] * s, v[1] * s, v[2] * s, Math.cos(angle / 2)]
}
export function rotate(q: Quat, v: V3): V3 {
  const [x, y, z, w] = q
  const [a, b, c] = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])]
  return [v[0] + w * a + y * c - z * b, v[1] + w * b + z * a - x * c, v[2] + w * c + x * b - y * a]
}
/** The short way from one rotation to another. */
export function between(a: Quat, b: Quat, t: number): Quat {
  const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1
  const c = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])
  if (c > 0.9995) return unit([a[0] + (b[0] * s - a[0]) * t, a[1] + (b[1] * s - a[1]) * t, a[2] + (b[2] * s - a[2]) * t, a[3] + (b[3] * s - a[3]) * t])
  const angle = Math.acos(c)
  const [m, n] = [Math.sin((1 - t) * angle) / Math.sin(angle), Math.sin(t * angle) / Math.sin(angle) * s]
  return [a[0] * m + b[0] * n, a[1] * m + b[1] * n, a[2] * m + b[2] * n, a[3] * m + b[3] * n]
}

/** 1 for a rotation, -1 for the mirror image of one. */
export const parity = (f: Frame) => dot(cross(f.x, f.y), f.z) < 0 ? -1 : 1
/** The rotation of a frame. A mirrored frame is read with its x axis turned back. */
export function spinOf(f: Frame): Quat {
  const x = scale(f.x, parity(f))
  const [m00, m10, m20] = x
  const [m01, m11, m21] = f.y
  const [m02, m12, m22] = f.z
  const trace = m00 + m11 + m22
  if (trace > 0) {
    const s = 2 * Math.sqrt(trace + 1)
    return unit([(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4])
  }
  if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22)
    return unit([s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s])
  }
  if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22)
    return unit([(m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s])
  }
  const s = 2 * Math.sqrt(1 + m22 - m00 - m11)
  return unit([(m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s])
}
/** A frame with this rotation, mirrored or not. */
export const frameAt = (q: Quat, side: number, at: V3): Frame => ({
  x: scale(rotate(q, [1, 0, 0]), side), y: normalize(rotate(q, [0, 1, 0])), z: normalize(rotate(q, [0, 0, 1])), at
})
