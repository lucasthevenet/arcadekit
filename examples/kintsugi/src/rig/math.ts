/** Small vector maths for the view. The fight itself uses `arcadekit/math`, which is exact on every machine. */
export type V3 = readonly [x: number, y: number, z: number]

export const v3 = (x = 0, y = 0, z = 0): V3 => [x, y, z]
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
]
export const length = (a: V3) => Math.hypot(a[0], a[1], a[2])
export const normalize = (a: V3): V3 => {
  const l = length(a)
  return l > 1e-9 ? scale(a, 1 / l) : [0, 1, 0]
}
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const mix3 = (a: V3, b: V3, t: number): V3 => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)]
export const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x))
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

/** A rigid placement: three columns for the axes, then the origin. The axes may be a reflection. */
export interface Frame {
  readonly x: V3
  readonly y: V3
  readonly z: V3
  readonly at: V3
}
export const identity: Frame = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], at: [0, 0, 0] }

export const turn = (f: Frame, v: V3): V3 => [
  f.x[0] * v[0] + f.y[0] * v[1] + f.z[0] * v[2],
  f.x[1] * v[0] + f.y[1] * v[1] + f.z[1] * v[2],
  f.x[2] * v[0] + f.y[2] * v[1] + f.z[2] * v[2]
]
export const place = (f: Frame, p: V3): V3 => add(turn(f, p), f.at)
export const compose = (a: Frame, b: Frame): Frame => ({
  x: turn(a, b.x),
  y: turn(a, b.y),
  z: turn(a, b.z),
  at: place(a, b.at)
})
/** Bring a world direction into a frame. */
export const unturn = (f: Frame, v: V3): V3 => [dot(f.x, v), dot(f.y, v), dot(f.z, v)]
export const unplace = (f: Frame, p: V3): V3 => unturn(f, sub(p, f.at))

/** Turn around x, then y, then z, in radians. */
export function euler(rx: number, ry: number, rz: number, at: V3 = [0, 0, 0]): Frame {
  const cx = Math.cos(rx), sx = Math.sin(rx)
  const cy = Math.cos(ry), sy = Math.sin(ry)
  const cz = Math.cos(rz), sz = Math.sin(rz)
  return {
    x: [cy * cz, cy * sz, -sy],
    y: [sx * sy * cz - cx * sz, sx * sy * sz + cx * cz, sx * cy],
    z: [cx * sy * cz + sx * sz, cx * sy * sz - sx * cz, cx * cy],
    at
  }
}
/** A frame whose -y axis points from `from` to `to`, with +z as near to `front` as it can be. Limbs are built this way. */
export function limb(from: V3, to: V3, front: V3): Frame {
  const y = normalize(sub(from, to))
  let x = cross(y, front)
  if (length(x) < 1e-4) x = cross(y, [0.3, 0.1, 1])
  x = normalize(x)
  return { x, y, z: cross(x, y), at: from }
}
