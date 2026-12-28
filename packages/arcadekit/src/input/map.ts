import type * as Effect from "effect/Effect"
import { mapping } from "../internal/node/maps.js"
import type { Deferred, Making, OnPage } from "../Node.js"
import type { Me } from "../Player.js"
import type { Action, Axis, Group, Value, Values, Vector } from "./actions.js"

type Axes<G> = { [K in keyof G]: G[K] extends Action<string, Axis | Vector> ? K : never }[keyof G]

/**
 * Change the axes and the vectors that the player of this branch sends to the match, for as long as this node lives. That is how a stick
 * is turned by the camera of who holds it. The node goes in a branch of `Seat.follow`, or of `Seat.each` with a match.
 *
 * `change` runs before every tick, on what the match is about to be sent. The room, a rollback and a replay only know its
 * result, so it may read what only this machine knows. What it leaves out stays as it was. A control that another node
 * holds back reads as let go. Buttons can be read and not changed. When several nodes change one group, each gets what the
 * one above it, or the one that was added earlier, has made of it.
 *
 * The branch comes with the first tick that has its player, and until then nothing is changed.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node } from "arcadekit"
 * import { Vec2 } from "arcadekit/math"
 *
 * const Pad = Input.actions("Pad", { Move: Input.vector(), Look: Input.axis() })
 *
 * // `Seat.each("Cameras", HeroCamera, { in: match })` adds one for each player at this machine.
 * export class HeroCamera extends Node.Service<HeroCamera>()("HeroCamera", {
 *   make: Effect.gen(function*() {
 *     const yaw = yield* Node.state(0)
 *     yield* Node.process(Effect.gen(function*() {
 *       const { Look } = yield* Input.read(Pad), dt = yield* Node.delta
 *       yield* yaw.update(yaw => yaw + 3 * Look * dt)
 *     }))
 *     yield* Input.map(Pad, ({ Move }) => Effect.map(yaw.get, yaw => ({ Move: Vec2.rotate(Move, yaw) })))
 *     return { yaw: yaw.get }
 *   })
 * }) {}
 * ```
 *
 * @category Sampling
 * @since 1.0.0-alpha.3
 */
export const map = <const G extends Group, R>(
  group: G, change: (values: Values<G>) => Effect.Effect<{ readonly [K in Axes<G>]?: Value<G[K]> }, never, R>
): Effect.Effect<void, never, Making | OnPage | Me | Deferred<R>> => mapping(group, change as never) as never
