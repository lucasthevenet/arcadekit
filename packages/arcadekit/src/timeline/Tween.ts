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
import { partsIn, shownOf, stepOf, timeOf, whole } from "../internal/node/clock.js"
import { Channel, Making, recall, recallClock } from "../internal/node/tree.js"
import * as Scalar from "../math/Scalar.js"

/** The curves that have a name. Each takes the part of the time that has passed, from 0 to 1. */
export const curves = Object.freeze({
  linear: (t: number) => t,
  inQuad: (t: number) => t * t,
  outQuad: (t: number) => t * (2 - t),
  inOutQuad: (t: number) => t < .5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2,
  inCubic: (t: number) => t ** 3,
  outCubic: (t: number) => 1 - (1 - t) ** 3,
  inOutCubic: (t: number) => t < .5 ? 4 * t ** 3 : 1 - 4 * (1 - t) ** 3,
  smooth: (t: number) => t * t * (3 - 2 * t),
  hold: (t: number) => t < 1 ? 0 : 1
})
/** How a value gets from one to the other: a curve by name, or the two inner points of a cubic Bézier curve. */
export type Ease = keyof typeof curves | readonly [x1: number, y1: number, x2: number, y2: number]
function bezier(a: number, b: number, t: number) {
  const u = 1 - t
  return 3 * u * t * (u * a + t * b) + t ** 3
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

/** On the way from one value to another, since a moment of the clock of its node. One that stands still takes no time. */
interface Glide<A> {
  readonly from: A
  readonly to: A
  readonly since: number
  readonly length: number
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
    const still = (value: A): Glide<A> => ({ from: value, to: value, since: timeOf(node), length: 0, ease: "linear" })
    const cell = cellOf(node, still(initial), undefined, {
      of: glide => ({ ...glide, since: glide.since / whole, length: glide.length / whole })
    })
    const arrived = signalOf<void>(new Channel({ node, at: node.signals++ }))
    const now = ({ from, to, since, length, ease }: Glide<A>) => {
      if (length > 0) recallClock(node)
      const time = shownOf(node) - since
      return time >= length ? to : time <= 0 ? from : mix(from, to, curve(ease)(time / length))
    }
    node.processes.push({ run: Effect.suspend(() => {
      recall(node, cell.at)
      const { since, length } = node.cells[cell.at] as Glide<A>, time = timeOf(node), due = since + length
      return length > 0 && due <= time && due > time - stepOf(node) ? arrived.emit() : Effect.void
    }) })
    return {
      get: Effect.map(cell.get, now), set: value => Effect.suspend(() => cell.set(still(value))), arrived,
      to: (value, duration, ease = "linear") => Effect.suspend(() => {
        curve(ease)
        return cell.update(last => ({ from: now(last), to: value, since: timeOf(node), length: partsIn(node.tree, duration), ease }))
      })
    }
  })
