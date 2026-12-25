import { add, cross, dot, scale, unit, type Vec } from "./mesh.ts"

/** Column-major, as WGSL reads it. */
export type Mat4 = Float32Array

export function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16)
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let sum = 0
      for (let k = 0; k < 4; k++) sum += a[k * 4 + r]! * b[c * 4 + k]!
      out[c * 4 + r] = sum
    }
  }
  return out
}

/** Distance to the near plane. Depth is `near / distance`, so it is 1 at the lens and 0 at the sky. */
export const near = 0.05

export interface Lens {
  readonly eye: Vec
  readonly right: Vec
  readonly up: Vec
  readonly forward: Vec
  /** Half the width of the picture one metre away, and half its height. */
  readonly spread: readonly [number, number]
}

/** Look from `eye` to `target`. `roll` turns the picture clockwise, `fov` is the horizontal angle in radians. */
export function lens(eye: Vec, target: Vec, fov: number, aspect: number, roll = 0): Lens {
  const forward = unit(add(target, scale(eye, -1)))
  const level = unit(cross(forward, [0, 1, 0]))
  const lift = cross(level, forward)
  const [c, s] = [Math.cos(roll), Math.sin(roll)]
  const right = add(scale(level, c), scale(lift, -s))
  const half = Math.tan(fov / 2)
  return { eye, forward, right, up: cross(right, forward), spread: [half, half / aspect] }
}

/** World to clip space with reversed, infinite depth. `jitter` shifts the picture by a fraction of clip space. */
export function projection({ eye, right, up, forward, spread }: Lens, jitter: readonly [number, number] = [0, 0]): Mat4 {
  const [w, h] = spread
  const row = (axis: Vec, k: number) => [...scale(axis, k), -dot(axis, eye) * k]
  const [f0, f1, f2, f3] = row(forward, 1)
  const x = row(right, 1 / w).map((n, i) => n + jitter[0] * [f0!, f1!, f2!, f3!][i]!)
  const y = row(up, 1 / h).map((n, i) => n + jitter[1] * [f0!, f1!, f2!, f3!][i]!)
  const out = new Float32Array(16)
  for (let i = 0; i < 4; i++) {
    out[i * 4] = x[i]!
    out[i * 4 + 1] = y[i]!
    out[i * 4 + 2] = i === 3 ? near : 0
    out[i * 4 + 3] = [f0!, f1!, f2!, f3!][i]!
  }
  return out
}

/** The picture the sun would take of a box: how wide, how high and how deep it is in metres. */
export function sunlight(sun: Vec, center: Vec, size: Vec, texels: number): Mat4 {
  const x = unit(cross([0, 1, 0], sun))
  const y = cross(sun, x)
  // Move in whole texels, so an edge does not crawl while the box follows the rider.
  const snap = (axis: Vec, span: number) => Math.round((dot(center, axis) / span) * texels) * (span / texels)
  const [cx, cy, cz] = [snap(x, size[0]), snap(y, size[1]), dot(center, sun)]
  const [w, h, d] = [2 / size[0], 2 / size[1], 1 / size[2]]
  return new Float32Array([
    x[0] * w, y[0] * h, -sun[0] * d, 0,
    x[1] * w, y[1] * h, -sun[1] * d, 0,
    x[2] * w, y[2] * h, -sun[2] * d, 0,
    -cx * w, -cy * h, 0.5 + cz * d, 1
  ])
}

/** Whether a ball touches the picture. Five planes are enough, because nothing is ever too far away. */
export function sight({ eye, right, up, forward, spread }: Lens) {
  const [w, h] = spread
  const planes = [
    add(scale(forward, w), right),
    add(scale(forward, w), scale(right, -1)),
    add(scale(forward, h), up),
    add(scale(forward, h), scale(up, -1)),
    forward
  ].map(unit)
  return (x: number, y: number, z: number, radius: number) => {
    const p: Vec = [x - eye[0], y - eye[1], z - eye[2]]
    return planes.every(plane => dot(plane, p) > -radius)
  }
}

/** Follow `target` without overshoot. `rate` is how many times per second the gap shrinks by a factor of e. */
export const ease = (value: number, target: number, rate: number, dt: number) =>
  target + (value - target) * Math.exp(-rate * dt)

export interface Spring {
  value: number
  speed: number
}
export const spring = (value = 0): Spring => ({ value, speed: 0 })

/** A damped spring of `hertz`, exact for any step, so a slow display moves like a fast one. */
export function pull(state: Spring, target: number, hertz: number, damping: number, dt: number) {
  const w = 2 * Math.PI * hertz
  const x = state.value - target
  const fade = Math.exp(-damping * w * dt)
  if (damping < 1) {
    const wd = w * Math.sqrt(1 - damping * damping)
    const [c, s] = [Math.cos(wd * dt), Math.sin(wd * dt)]
    const b = (state.speed + damping * w * x) / wd
    state.value = target + fade * (x * c + b * s)
    state.speed = fade * (state.speed * c - ((damping * w * state.speed + w * w * x) / wd) * s)
  } else {
    const b = state.speed + w * x
    const slow = Math.exp(-w * dt)
    state.value = target + (x + b * dt) * slow
    state.speed = (state.speed - w * b * dt) * slow
  }
  return state.value
}
