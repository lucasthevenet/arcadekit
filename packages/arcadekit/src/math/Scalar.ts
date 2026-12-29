import * as drive from "./accelerate.js"
import * as follow from "./follow.js"
import { finite } from "./internal.js"

export { sin, cos, atan2 } from "./angles.js"
export { exp } from "./exp.js"

export const radians = (degrees: number) => finite(degrees * (Math.PI / 180))
export const degrees = (radians: number) => finite(radians * (180 / Math.PI))

export function clamp(value: number, min: number, max: number) {
  if (finite(min) > finite(max)) throw new RangeError("Inverted range")
  return Math.min(max, Math.max(min, finite(value)))
}

/** Wrap into [min, max), including negative inputs. */
export function wrap(value: number, min: number, max: number) {
  const span = finite(max - min)
  if (span <= 0) throw new RangeError("Expected a positive interval")
  if (value >= min && value < max) return finite(value)
  const offset = finite(value - min) % span
  const result = offset < 0 ? max + offset : min + offset
  return finite(result >= max ? min : result)
}

export function lerp(start: number, end: number, t: number) {
  // Preserve a fixed coordinate exactly when following an axis-aligned edge.
  if (start === end) {
    finite(t)
    return finite(start)
  }
  return finite(start * (1 - t) + end * t)
}
export const angleDelta = (start: number, end: number) => wrap(end - start, -Math.PI, Math.PI)
export const lerpAngle = (start: number, end: number, t: number) => finite(start + angleDelta(start, end) * t)

export function smoothstep(start: number, end: number, value: number) {
  if (finite(end) <= finite(start)) throw new RangeError("Expected increasing edges")
  const t = clamp((value - start) / (end - start), 0, 1)
  return t * t * (3 - 2 * t)
}

/** A value and how fast it changes, in units per second. It is plain data, so `Node.state` can hold it. */
export interface Motion { readonly value: number; readonly velocity: number }
/** How a spring behaves. This does not depend on the units of the value. */
export interface Spring {
  /** Swings per second when nothing slows it down. */
  readonly frequency: number
  /** At 0 it swings forever. Below 1 it goes past the target, 1 is the fastest that does not, and above 1 it creeps. */
  readonly damping: number
}

const turn = 2 * Math.PI
const numbers: follow.Space<number, number> = {
  delta: (from, to) => finite(finite(to) - finite(from)), went: (was, target) => finite(target - finite(was)) || undefined,
  sum: (a, i, b, j, c = 0, k = 0) => finite(a * i + b * j + c * k),
  goal: (_, __, target) => finite(target), place: (goal, offset) => finite(goal + offset),
  near: follow.close, same: (a, b) => a === b, still: velocity => finite(velocity) === 0, zero: 0
}
/** The target on the turn that the value is on, and exactly the target when that is the same one. */
const onTurn = (value: number, way: number, target: number) => finite(target + turn * Math.round((value + way - target) / turn))
const angles: follow.Space<number, number> = {
  ...numbers, delta: angleDelta,
  went(was, target, way) {
    const went = angleDelta(was, target)
    // The value was more than half a turn behind, so the two short ways do not agree on where the target came from.
    return Math.abs(way - went) > Math.PI ? undefined : went || undefined
  },
  goal: onTurn
}

/**
 * Go after a target for `dt` seconds: fast at first, then slower. After `time` seconds about a third of the way is left,
 * and after three times as long a twentieth. The result does not depend on how the time is cut into steps.
 *
 * `was` is where the target was `dt` seconds ago. Give it for a target that moves on every step, such as a car, and the
 * value stays `time` seconds behind. Leave it out for a target that is set now and then, such as by a key or a teleport.
 *
 * @example
 * ```ts
 * import { Scalar } from "arcadekit/math"
 *
 * // A car speeds up to 40 for one second. One step gives the same as sixty.
 * export const once = Scalar.damp(0, 40, 0.4, 1)
 * let speed = 0
 * for (let i = 0; i < 60; i++) speed = Scalar.damp(speed, 40, 0.4, 1 / 60)
 * ```
 *
 * @category Following
 * @since 1.0.0-alpha.3
 */
export const damp = (value: number, target: number, time: number, dt: number, was?: number): number =>
  follow.damp(numbers, value, target, time, dt, was)
/** `damp` for an angle. It goes the short way and is never wrapped, so it does not jump by a turn. */
export const dampAngle = (value: number, target: number, time: number, dt: number, was?: number): number =>
  follow.damp(angles, value, target, time, dt, was)
/**
 * Go after a target, and set off gently too. It never swings. It keeps a velocity, so it does not jerk when the target
 * jumps. `time` and `was` are those of `damp`.
 */
export const smoothDamp = (state: Motion, target: number, time: number, dt: number, was?: number): Motion =>
  follow.smoothDamp(numbers, state, target, time, dt, was)
/** `smoothDamp` for an angle. It goes the short way and is never wrapped. */
export const smoothDampAngle = (state: Motion, target: number, time: number, dt: number, was?: number): Motion =>
  follow.smoothDamp(angles, state, target, time, dt, was)
/** Go after a target as something on a spring does: past it and back, unless `damping` is 1 or more. `was` is that of `damp`. */
export const spring = (state: Motion, target: number, spring: Spring, dt: number, was?: number): Motion =>
  follow.swing(numbers, state, target, spring, dt, was)
/** `spring` for an angle. It goes the short way and is never wrapped. */
export const springAngle = (state: Motion, target: number, spring: Spring, dt: number, was?: number): Motion =>
  follow.swing(angles, state, target, spring, dt, was)

/** How something speeds up and slows down. The times are in seconds, and each is for the whole of `speed`. */
export interface Handling {
  /** Full speed, in units per second. */
  readonly speed: number
  /** From rest to full speed. */
  readonly accelerate: number
  /** From full speed to rest when it steers nowhere, and from too fast to the speed that it steers for. */
  readonly brake: number
  /** To lose full speed that goes another way than it steers. Without it, the shorter of the other two. */
  readonly turn?: number
}

/**
 * Go `by` nearer to the target, and never past it. `by` is a distance, so for an even rate it is `rate * dt`. `Infinity`
 * arrives at once.
 *
 * @example
 * ```ts
 * import { Scalar } from "arcadekit/math"
 *
 * // A door that opens by 2 metres per second is there after half a second.
 * let open = 0
 * for (let i = 0; i < 30; i++) open = Scalar.moveTowards(open, 1, 2 / 60)
 * ```
 *
 * @category Moving
 * @since 1.0.0-alpha.3
 */
export function moveTowards(value: number, target: number, by: number): number {
  const way = finite(target) - finite(value)
  return finite(drive.part(Math.abs(way), by) === 1 ? target : value + Math.sign(way) * by)
}
/** `moveTowards` for an angle. It goes the short way and is never wrapped, so it does not jump by a turn. */
export function moveTowardsAngle(value: number, target: number, by: number): number {
  const way = angleDelta(value, target)
  return drive.part(Math.abs(way), by) === 1 ? onTurn(value, way, target) : finite(value + Math.sign(way) * by)
}
/**
 * The velocity after `dt` seconds of steering. `steer` says where to and how hard, from -1 to 1, as an `Input.axis` does.
 * The result does not depend on how the time is cut into steps.
 *
 * `grip` is how well the ground holds: 1 where the times were set, 0.1 on ice, and 0 for no hold at all. It divides all
 * three times.
 *
 * @example
 * ```ts
 * import { Scalar } from "arcadekit/math"
 *
 * const run: Scalar.Handling = { speed: 6, accelerate: 0.2, brake: 0.1 }
 * export const stone = Scalar.accelerate(0, 1, run, 0.1) // 3, half of full speed after half of the time
 * export const ice = Scalar.accelerate(0, 1, run, 0.1, 0.1) // 0.3
 * ```
 *
 * @category Moving
 * @since 1.0.0-alpha.3
 */
export const accelerate = (velocity: number, steer: number, how: Handling, dt: number, grip = 1): number =>
  drive.line(velocity, steer, how, dt, grip)
