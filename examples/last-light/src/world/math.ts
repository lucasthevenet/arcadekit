import { add, cross, dot, scale, unit, type Vec } from "./mesh.ts"

/** Column-major, as WGSL reads it. */
export type Mat4 = Float32Array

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

/** World to clip space with reversed, infinite depth. */
export function projection({ eye, right, up, forward, spread }: Lens): Mat4 {
  const row = (axis: Vec, k: number) => [...scale(axis, k), -dot(axis, eye) * k]
  const [x, y, z] = [row(right, 1 / spread[0]), row(up, 1 / spread[1]), row(forward, 1)]
  return new Float32Array([0, 1, 2, 3].flatMap(i => [x[i]!, y[i]!, i === 3 ? near : 0, z[i]!]))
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
