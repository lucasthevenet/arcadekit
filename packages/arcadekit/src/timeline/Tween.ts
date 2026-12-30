/**
 * A value that glides to where it is told to go, such as the light of a menu or the lean of a car. Each time it starts from
 * where it is, so it can be sent elsewhere on its way without a jump.
 *
 * For a sequence that is known when you write it, use a `Timeline`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node } from "arcadekit"
 * import { Tween } from "arcadekit/timeline"
 *
 * export const Pad = Input.actions("Pad", { Open: Input.button(), Close: Input.button() })
 *
 * export class Drawer extends Node.Service<Drawer>()("Drawer", {
 *   make: Effect.gen(function*() {
 *     const width = yield* Tween.make(0)
 *     yield* Node.connect(Input.pressed(Pad.Open), () => width.to(240, "300 millis", "outCubic"))
 *     yield* Node.connect(Input.pressed(Pad.Close), () => width.to(0, "200 millis"))
 *     return { width: width.get }
 *   })
 * }) {}
 * ```
 */
import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import { cellOf, type Heard, signalOf } from "../internal/node/cell.js"
import { exact, ticksIn, timeIn } from "../internal/node/time.js"
import { Channel, Making, recall } from "../internal/node/tree.js"
import * as Scalar from "../math/Scalar.js"

/** Not `t ** 3`, which engines round in their own way. A product has the same bits in all of them. */
const cube = (t: number) => t * t * t
const out = (f: (t: number) => number) => (t: number) => 1 - f(1 - t)
const inOut = (f: (t: number) => number) => (t: number) => t < .5 ? f(2 * t) / 2 : 1 - f(2 - 2 * t) / 2
const sine = (t: number) => 1 - Scalar.sin((1 - t) * Math.PI / 2)
const expo = (t: number) => t === 0 ? 0 : Scalar.exp(10 * (t - 1) * Math.LN2)
/** Not `(s + 1) * t ** 3 - s * t ** 2`, which rounds to a little less than 1 at its end. */
const back = (s: number) => (t: number) => cube(t) - s * t * t * (1 - t)
/** A swing takes `p` tenths of the time. */
const elastic = (p: number) => (t: number) => t === 0 ? 0 : expo(t) * Scalar.cos(20 * Math.PI / p * (t - 1))
/** Each hop is twice as long as the one before. They touch down where x is 0, 1, 3 and 7. */
const bounce = (t: number) => {
  const x = 11 * t, a = x < 1 ? 0 : x < 3 ? 1 : x < 7 ? 3 : 7
  return (x - a) * (2 * a + 1 - x) / 16
}
/**
 * The curves that have a name. Each takes the part of the time that has passed, from 0 to 1. The back and elastic ones go
 * below 0 or above 1 on their way.
 */
export const curves = Object.freeze({
  linear: (t: number) => t,
  inQuad: (t: number) => t * t,
  outQuad: (t: number) => t * (2 - t),
  inOutQuad: (t: number) => t < .5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t),
  inCubic: cube,
  outCubic: (t: number) => 1 - cube(1 - t),
  inOutCubic: (t: number) => t < .5 ? 4 * cube(t) : 1 - 4 * cube(1 - t),
  inSine: sine,
  outSine: out(sine),
  inOutSine: inOut(sine),
  inExpo: expo,
  outExpo: out(expo),
  inOutExpo: inOut(expo),
  inBack: back(1.70158),
  outBack: out(back(1.70158)),
  inOutBack: inOut(back(1.70158 * 1.525)),
  inElastic: elastic(3),
  outElastic: out(elastic(3)),
  inOutElastic: inOut(elastic(4.5)),
  inBounce: bounce,
  outBounce: out(bounce),
  inOutBounce: inOut(bounce),
  smooth: (t: number) => t * t * (3 - 2 * t),
  hold: (t: number) => t < 1 ? 0 : 1
})
/** How a value gets from one to the other: a curve by name, or the two inner points of a cubic Bézier curve. */
export type Ease = keyof typeof curves | readonly [x1: number, y1: number, x2: number, y2: number]
function bezier(a: number, b: number, t: number) {
  const u = 1 - t
  return 3 * u * t * (u * a + t * b) + cube(t)
}

/**
 * The function of an ease.
 *
 * @category Sampling
 */
export function curve(ease: Ease): (t: number) => number {
  if (typeof ease === "string") {
    if (!Object.hasOwn(curves, ease)) throw new TypeError("Unknown easing curve")
    return curves[ease]
  }
  const [x1, y1, x2, y2] = ease
  if (ease.length !== 4 || !ease.every(Number.isFinite) || x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) {
    throw new RangeError("Expected a cubic Bézier with x coordinates in [0, 1]")
  }
  return t => {
    if (t === 0 || t === 1) return t
    // Invert the time coordinate, even for curves with a horizontal tangent.
    let lo = 0, hi = 1
    for (let i = 0; i < 32; i++) {
      const mid = (lo + hi) * .5
      if (bezier(x1, x2, mid) < t) lo = mid
      else hi = mid
    }
    return bezier(y1, y2, (lo + hi) * .5)
  }
}

/**
 * A number on its way between two others, without a node.
 *
 * @category Sampling
 */
export function sample(from: number, to: number, progress: number, ease: Ease = "linear") {
  if (!Number.isFinite(progress)) throw new RangeError("Expected finite progress")
  return Scalar.lerp(from, to, curve(ease)(Math.max(0, Math.min(progress, 1))))
}

/** A value in a node that glides. */
export interface Tween<A> {
  /** Where the value is. While a page is drawn it is on its way between two ticks. */
  readonly get: Effect.Effect<A>
  /** Put it somewhere at once. */
  readonly set: (value: A) => Effect.Effect<void>
  /** Send it somewhere from where it is now. This takes the place of the last place it was sent to. */
  readonly to: (value: A, duration: Duration.Input, ease?: Ease) => Effect.Effect<void>
  /** It came to where it was sent. */
  readonly arrived: Heard<void>
}

/** On the way from one value to another since a tick. One that stands still takes no ticks. */
interface Glide<A> {
  readonly from: A
  readonly to: A
  readonly since: number
  readonly ticks: number
  readonly ease: Ease
}

/**
 * Give this node a value that glides. A value that is not a number needs a function that mixes two of them, such as
 * `Vec2.lerp`.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const make: {
  (initial: number): Effect.Effect<Tween<number>, never, Making>
  <A>(initial: A, mix: (from: A, to: A, t: number) => A): Effect.Effect<Tween<A>, never, Making>
} = <A>(initial: A, mix: (from: A, to: A, t: number) => A = Scalar.lerp as never): Effect.Effect<Tween<A>, never, Making> =>
  Effect.map(Making, node => {
    const { tree } = node, clock = timeIn(node)
    // It has been there for ever, so it does not say since when the node is.
    const still = (value: A): Glide<A> => ({ from: value, to: value, since: 0, ticks: 0, ease: "linear" })
    const cell = cellOf(node, still(initial))
    const arrived = signalOf<void>(new Channel({ node, at: node.signals++ }))
    const now = ({ from, to, since, ticks, ease }: Glide<A>) => {
      const time = exact(clock.now - since) - (1 - tree.alpha) * clock.pace
      return time >= ticks ? to : time <= 0 ? from : mix(from, to, curve(ease)(time / ticks))
    }
    node.processes.push(Effect.suspend(() => {
      recall(node, cell.at)
      const { since, ticks } = node.cells[cell.at] as Glide<A>
      const past = exact(clock.now - since - ticks)
      return ticks > 0 && past >= 0 && past < clock.pace ? arrived.emit() : Effect.void
    }))
    return {
      get: Effect.map(cell.get, now), set: value => Effect.suspend(() => cell.set(still(value))), arrived,
      to: (value, duration, ease = "linear") => Effect.suspend(() => {
        curve(ease)
        return cell.update(last => ({ from: now(last), to: value, since: clock.now, ticks: ticksIn(tree, duration), ease }))
      })
    }
  })
