import type * as Effect from "effect/Effect"
import { mapping } from "../internal/node/maps.js"
import type { Deferred, Making, OnPage } from "../Node.js"
import type { Me } from "../Player.js"
import type { Action, Axis, Group, Values } from "./actions.js"

type Axes<G> = { [K in keyof G]: G[K] extends Action<string, Axis> ? K : never }[keyof G]

/**
 * Change the axes that the player of this branch sends to the match, for as long as this node lives. That is how a stick
 * is turned by the camera of who holds it. The node goes in a branch of `Seat.follow`, or of `Seat.each` with a match.
 *
 * `change` runs before every tick, on what the match is about to be sent. The room, a rollback and a replay only know its
 * result, so it may read what only this machine knows. An axis it leaves out stays as it was. A control that another node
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
 * const Pad = Input.actions("Pad", {
 *   MoveX: Input.axis([Input.keys("KeyA", "KeyD")]),
 *   MoveY: Input.axis([Input.keys("KeyW", "KeyS")]),
 *   Look: Input.axis([Input.keys("KeyQ", "KeyE")])
 * })
 *
 * // `Seat.each("Cameras", HeroCamera, { in: match })` adds one for each player at this machine.
 * export class HeroCamera extends Node.Service<HeroCamera>()("HeroCamera", {
 *   make: Effect.gen(function*() {
 *     const yaw = yield* Node.state(0)
 *     yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Look }) => yaw.update(yaw => yaw + Look / 20)))
 *     yield* Input.map(Pad, ({ MoveX, MoveY }) => Effect.map(yaw.get, yaw => {
 *       const { x, y } = Vec2.rotate(Vec2.make(MoveX, MoveY), yaw)
 *       return { MoveX: x, MoveY: y }
 *     }))
 *     return { yaw: yaw.get }
 *   })
 * }) {}
 * ```
 *
 * @category Sampling
 * @since 1.0.0-alpha.3
 */
export const map = <const G extends Group, R>(
  group: G, change: (values: Values<G>) => Effect.Effect<{ readonly [K in Axes<G>]?: number }, never, R>
): Effect.Effect<void, never, Making | OnPage | Me | Deferred<R>> => mapping(group, change as never) as never
