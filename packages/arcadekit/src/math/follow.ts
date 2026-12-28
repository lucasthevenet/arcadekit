/**
 * The arithmetic of `damp`, `smoothDamp` and `spring`, once for every kind of value.
 *
 * All of it is + - * / and a square root, `sinCos`, `atan2` and `exp`. So every JavaScript engine gives the same bits.
 */
import { sinCos } from "./angles.js"
import { exp } from "./exp.js"
import type { Spring } from "./Scalar.js"

/** What a kind of value says about itself. `V` is the difference of two of them, and also a velocity. */
export interface Space<A, V> {
  /** How far it is from one to the other. An angle and a rotation go the short way. */
  readonly delta: (from: A, to: A) => V
  /** How far the target went, or nothing when it stood still or when the short way does not say which way it went. */
  readonly went: (was: A, target: A, way: V) => V | undefined
  /** `a * i + b * j + c * k`. */
  readonly sum: (a: V, i: number, b: V, j: number, c?: V, k?: number) => V
  /** The target, written as `value` is: on the same turn, and with the sign of the same rotation. */
  readonly goal: (value: A, way: V, target: A) => A
  /** What is `offset` away from the goal. */
  readonly place: (goal: A, offset: V, value: A) => A
  /** So near to the goal that nothing is left to show. */
  readonly near: (offset: V, goal: A) => boolean
  readonly same: (a: A, b: A) => boolean
  readonly still: (velocity: V) => boolean
  readonly zero: V
}
export interface Motion<A, V> { readonly value: A; readonly velocity: V }

/**
 * A follower that comes this close to a target that stands still is put on it. Beside a large number the last bits are
 * coarser than 1e-12, so there it is four of those.
 */
export const close = (offset: number, goal: number) => Math.abs(offset) <= Math.max(1e-12, Math.abs(goal) * 2 ** -50)

function seconds(value: number, what: string) {
  if (!(value >= 0 && value < Infinity)) throw new RangeError(`${what} is 0 seconds or more`)
}
/** e^-s for s from 0. Past 746 nothing is left, and the exponent of a very short time can be infinite. */
const fade = (s: number) => s > 746 ? 0 : exp(-s)
/** 1 - e^-s. For a small s the subtraction would lose the digits that count, so it is the series there. */
function done(s: number) {
  if (s >= 0.03125) return 1 - fade(s)
  let sum = 1
  for (let i = 9; i >= 2; i--) sum = 1 - sum * s / i
  return s * sum
}

export function damp<A, V>(space: Space<A, V>, value: A, target: A, time: number, dt: number, was: A | undefined): A {
  seconds(time, "The time of a damp")
  seconds(dt, "A step")
  const way = space.delta(value, target), goal = space.goal(value, way, target)
  const went = was === undefined ? undefined : space.went(was, target, way)
  if (dt === 0) return value
  const s = dt / time, gone = s > 0 ? done(s) : 0, left = 1 - gone
  if (time > 0) {
    // Minus the way to the target is where the value is, seen from the target. A target that went evenly from `was` ends
    // up `time` ahead, and this much of its way does not show yet.
    const offset = went ? space.sum(way, -left, went, s > 0 ? left - gone / s : 0) : space.sum(way, -left, space.zero, 0)
    if (went || !space.near(offset, goal)) return space.place(goal, offset, value)
  }
  return space.same(value, goal) ? value : goal
}

/**
 * What `dt` seconds make of a spring that is `x` from a target that stands still and moves at `v`:
 * `x' = xx x + xv v` and `v' = vx x + vv v`. This solves `x'' + 2 ζ ω x' + ω² x = 0`, so two half steps are one whole step.
 */
function step(omega: number, zeta: number, dt: number) {
  const wt = omega * dt, at = zeta * wt
  // How far it swings in the step, or how far its two decays are apart. Written so that neither ends of the range overflow.
  const y = Math.sqrt(Math.abs(zeta - 1)) * Math.sqrt(zeta + 1) * wt
  // e^(-ζ ω dt) times cos y and sin y / y while it swings, and times cosh y and sinh y / y when it creeps.
  let c: number, s: number
  if (y <= 1e-2) {
    // Next to critical damping both of those divide two small numbers, so it is their series.
    const e = fade(at), z = zeta < 1 ? -y * y : y * y
    c = e * (1 + z / 2 * (1 + z / 12 * (1 + z / 30)))
    s = e * (1 + z / 6 * (1 + z / 20 * (1 + z / 42)))
  } else if (zeta < 1) {
    // Once nothing is left, the angle can be infinite.
    const e = fade(at), [sin, cos] = e === 0 ? [0, 0] : sinCos(y)
    c = e * cos
    s = e * sin / y
  } else {
    const rate = zeta + Math.sqrt(zeta - 1) * Math.sqrt(zeta + 1), slow = fade(wt / rate), fast = fade(wt * rate)
    c = (slow + fast) / 2
    s = (slow - fast) / (2 * y)
  }
  // Once nothing is left, an infinite number of swings must not turn the zeros into something that is not a number.
  if (c === 0 && s === 0) return { xx: 0, xv: 0, vx: 0, vv: 0 }
  return { xx: c + at * s, xv: dt * s, vx: -omega * wt * s, vv: c - at * s }
}

function spring<A, V>(
  space: Space<A, V>, state: Motion<A, V>, target: A, omega: number, zeta: number, dt: number, was: A | undefined
): Motion<A, V> {
  seconds(dt, "A step")
  const { value, velocity } = state, way = space.delta(value, target), goal = space.goal(value, way, target)
  const went = was === undefined ? undefined : space.went(was, target, way)
  // The same object, so a `Node.state` that holds it has not changed.
  if (space.still(velocity) && space.same(value, goal) && !went || dt === 0) return state
  // It is there at once, and goes as fast as the target does.
  if (omega === Infinity) return Object.freeze({ value: goal, velocity: went ? space.sum(went, 1 / dt, space.zero, 0) : space.zero })
  const { xx, xv, vx, vv } = step(omega, zeta, dt)
  if (!went) {
    const offset = space.sum(way, -xx, velocity, xv), next = space.sum(way, -vx, velocity, vv)
    if (space.near(offset, goal) && space.near(space.sum(next, 1 / omega, space.zero, 0), goal)) return Object.freeze({ value: goal, velocity: space.zero })
    const at = space.place(goal, offset, value)
    // Beside a large number the last steps are smaller than its last digit, so the value stops a few of those short.
    return space.same(at, value) && space.still(space.sum(next, 1, velocity, -1)) ? state : Object.freeze({ value: at, velocity: next })
  }
  // For a place that goes along with an even target, `2 ζ / ω` seconds behind it, that target stands still. The spring is
  // solved there. `far` is how far that place is from where the target was, in parts of the way the target went.
  const far = 1 + 2 * zeta / (omega * dt)
  return Object.freeze({
    value: space.place(goal, space.sum(way, -xx, velocity, xv, went, xx * far - xv / dt - (far - 1)), value),
    velocity: space.sum(way, -vx, velocity, vv, went, vx * far + (1 - vv) / dt)
  })
}

/** With ω = 2 / time, what follows something that moves evenly is `time` behind it, as with `damp`. */
export function smoothDamp<A, V>(space: Space<A, V>, state: Motion<A, V>, target: A, time: number, dt: number, was: A | undefined) {
  seconds(time, "The time of a smoothDamp")
  return spring(space, state, target, 2 / time, 1, dt, was)
}
export function swing<A, V>(space: Space<A, V>, state: Motion<A, V>, target: A, { frequency, damping }: Spring, dt: number, was: A | undefined) {
  if (!(frequency > 0 && frequency < Infinity)) throw new RangeError("The frequency of a spring is more than 0")
  if (!(damping >= 0 && damping < Infinity)) throw new RangeError("The damping of a spring is 0 or more")
  return spring(space, state, target, 2 * Math.PI * frequency, damping, dt, was)
}
