/**
 * Play a sequence that is known when you write it, such as the entrance of a boss or a cutscene. A timeline moves values
 * and runs effects at set times. It belongs to the node that makes it: it is saved and rolled back with the node, and
 * ends with it.
 *
 * For a value that is told where to go while the game runs, use a `Tween`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Timeline } from "arcadekit/timeline"
 *
 * export class Door extends Node.Service<Door>()("Door", {
 *   make: Effect.gen(function*() {
 *     const solid = yield* Node.state(true)
 *     const opening = yield* Timeline.make({
 *       from: { lift: 0, light: 0 },
 *       play: Timeline.sequence(
 *         Timeline.to("light", 1, "200 millis"),
 *         Timeline.parallel(
 *           Timeline.to("lift", 90, "1 second", "outCubic"),
 *           Timeline.to("light", 0, "1 second")
 *         ),
 *         Timeline.call(solid.set(false), { onSkip: true })
 *       )
 *     })
 *     return { open: opening.play, lift: opening.values.lift, solid: solid.get }
 *   })
 * }) {}
 * ```
 */
import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import { type Heard, signalOf } from "../internal/node/cell.js"
import { playbackOf, type Step } from "../internal/node/playback.js"
import { Channel, Making, type Run } from "../internal/node/tree.js"
import type { Deferred } from "../Node.js"
import { curve, type Ease } from "./Tween.js"

/** One part of a timeline, or a whole one. `K` is the values it moves, and `R` is what its effects ask for. */
export interface Part<out K extends string = never, out R = never> {
  readonly "~arcadekit/Timeline/Part": { readonly moves: K; readonly needs: R }
}
type Moves<P> = P extends Part<infer K, any> ? K : never
type Needs<P> = P extends Part<any, infer R> ? R : never
type Parts = readonly Part<any, any>[]

const part = (step: Step) => Object.freeze(step) as never
const steps = (parts: Parts) => Object.freeze([...parts]) as unknown as readonly Step[]

/**
 * Let time pass. `"Infinity"` waits for good, so the timeline stays there until it is skipped, sought or ends with its
 * node. Nothing can come after that.
 *
 * @category Parts
 * @since 1.0.0-alpha.3
 */
export const wait = (duration: Duration.Input): Part => part({ _tag: "Wait", duration })

/**
 * Move a value of `from` to another one, from where the timeline has it by then.
 *
 * @category Parts
 * @since 1.0.0-alpha.3
 */
export function to<const K extends string>(track: K, value: number, duration: Duration.Input, ease: Ease = "linear"): Part<K> {
  if (!Number.isFinite(value)) throw new TypeError(`The timeline cannot move ${JSON.stringify(track)} to ${value}`)
  return part({ _tag: "To", track, value, duration, ease: curve(ease) })
}

/**
 * Run an effect when the timeline gets here, such as an announcement or a hit. What stands at the start runs as soon as
 * the timeline plays. Skipping leaves it out, unless it is marked `onSkip`. Seeking never runs it.
 *
 * @category Parts
 * @since 1.0.0-alpha.3
 */
export const call = <R>(effect: Effect.Effect<unknown, never, R>, options: { readonly onSkip?: boolean } = {}): Part<never, R> =>
  part({ _tag: "Call", effect: effect as Run<unknown>, onSkip: options.onSkip ?? false })

/**
 * Run an effect on every tick of a stretch of time, with how much of it has passed. That is more than 0 at the first tick
 * and 1 at the last. A tick that a `Node.timeScale` makes longer counts as several.
 *
 * @category Parts
 * @since 1.0.0-alpha.3
 */
export const during = <R>(
  duration: Duration.Input, effect: (progress: number) => Effect.Effect<unknown, never, R>
): Part<never, R> => part({ _tag: "During", duration, effect: effect as (progress: number) => Run<unknown> })

/**
 * One part after another.
 *
 * @category Parts
 * @since 1.0.0-alpha.3
 */
export const sequence = <const P extends Parts>(...parts: P): Part<Moves<P[number]>, Needs<P[number]>> =>
  part({ _tag: "Sequence", steps: steps(parts) })

/**
 * All parts at once. It takes as long as the longest of them. Two of them cannot move the same value at the same time.
 *
 * @category Parts
 * @since 1.0.0-alpha.3
 */
export const parallel = <const P extends Parts>(...parts: P): Part<Moves<P[number]>, Needs<P[number]>> =>
  part({ _tag: "Parallel", steps: steps(parts) })

/**
 * A part several times in a row.
 *
 * @category Parts
 * @since 1.0.0-alpha.3
 */
export function repeat<K extends string, R>(times: number, body: Part<K, R>): Part<K, R> {
  if (!Number.isSafeInteger(times) || times < 1) throw new RangeError("A part repeats a whole number of times")
  return part({ _tag: "Sequence", steps: steps(Array.from({ length: times }, () => body)) })
}

/** A timeline in a node. Times are in seconds. */
export interface Timeline<K extends string = never> {
  /** The values it moves. While a page is drawn they are on their way between two ticks. */
  readonly values: { readonly [P in K]: Effect.Effect<number> }
  readonly playing: Effect.Effect<boolean>
  /** How far it is from its start. */
  readonly at: Effect.Effect<number>
  /** How far it is from its end. */
  readonly left: Effect.Effect<number>
  /** How long all of it takes. */
  readonly duration: number
  /** Play it from the start, also when it plays already. */
  readonly play: Effect.Effect<void>
  readonly pause: Effect.Effect<void>
  /** Go on after a pause. It does nothing at the end. */
  readonly resume: Effect.Effect<void>
  /** Go somewhere without running what stands on the way or there. It goes on from there if it plays. */
  readonly seek: (to: Duration.Input) => Effect.Effect<void>
  /** Go to the end, and run the calls marked `onSkip` that were still to come. */
  readonly skip: Effect.Effect<void>
  /** It came to its end, or was skipped to it. */
  readonly finished: Heard<void>
}

export interface Options<K extends string, R> {
  /** What the timeline moves, and where each value starts. */
  readonly from?: Readonly<Record<K, number>>
  readonly play: Part<NoInfer<K>, R>
  /** Start as soon as the node is ready. Otherwise it waits for `play`. */
  readonly autoplay?: boolean
  /** Start over at the end, until it is paused, skipped or ends with its node. */
  readonly loop?: boolean
}

/**
 * Give this node a timeline. It goes on by one tick in each tick, from the one after it was started. Under a
 * `Node.timeScale` below 1 it goes on by a part of one, and each `during` still comes to 1. Above 1 it plays several ticks
 * one after another in the same one, as it does at full speed. A call that pauses it, or sends it elsewhere, ends that.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const make = <const K extends string = never, R = never>(
  options: Options<K, R>
): Effect.Effect<Timeline<K>, never, Making | Deferred<R>> => Effect.flatMap(Making, node => {
  const finished = signalOf<void>(new Channel({ node, at: node.signals++ }))
  const { playback, started } = playbackOf(node, options as never, finished.emit())
  return Effect.as(started, { ...playback, finished: finished as Heard<void> })
}) as never
