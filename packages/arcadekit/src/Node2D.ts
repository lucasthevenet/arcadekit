/**
 * Nodes that are somewhere in the plane. A node is placed relative to the one above it, so a turret goes where its tank
 * goes. A body from `arcadekit/physics/2d` has a place of its own.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node2D } from "arcadekit"
 *
 * class Turret extends Node.Service<Turret>()("Turret", {
 *   make: Effect.fn(function*({ at }: { readonly at: Node2D.At }) {
 *     const aim = yield* Node2D.place(at)
 *     return { turn: (by: number) => aim.update(pose => ({ ...pose, angle: pose.angle + by })), muzzle: Node2D.pose }
 *   })
 * }) {}
 * ```
 */
import * as Effect from "effect/Effect"
import type { Ref, State } from "./internal/node/cell.js"
import { localTo, placed } from "./internal/node/place.js"
import type { Making, Space } from "./internal/node/tree.js"
import type { Deferred, OnPage, Reading } from "./Node.js"
import * as Scalar from "./math/Scalar.js"
import type { Vec2 } from "./math/Vec2.js"

/** A position and a rotation in radians. */
export interface Pose {
  readonly x: number
  readonly y: number
  readonly angle: number
}
/** A pose that need not name its angle. */
export interface At {
  readonly x: number
  readonly y: number
  readonly angle?: number
}

/**
 * A pose given relative to another one, as seen from outside.
 *
 * @category Poses
 * @since 1.0.0-alpha.3
 */
export function compose(above: Pose, own: At): Pose {
  const cos = Scalar.cos(above.angle), sin = Scalar.sin(above.angle)
  return {
    x: above.x + own.x * cos - own.y * sin, y: above.y + own.x * sin + own.y * cos, angle: above.angle + (own.angle ?? 0)
  }
}

/**
 * A pose as seen from another one, which {@link compose} takes back.
 *
 * @category Poses
 * @since 1.0.0-alpha.3
 */
export function relative(above: Pose, pose: Pose): Pose {
  const cos = Scalar.cos(above.angle), sin = Scalar.sin(above.angle), x = pose.x - above.x, y = pose.y - above.y
  return { x: x * cos + y * sin, y: y * cos - x * sin, angle: pose.angle - above.angle }
}

/**
 * The pose this far from one to another, turning the short way.
 *
 * @category Poses
 * @since 1.0.0-alpha.3
 */
export function lerp(from: Pose, to: Pose, t: number): Pose {
  const turn = to.angle - from.angle, short = turn - 2 * Math.PI * Math.round(turn / (2 * Math.PI))
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, angle: from.angle + short * t }
}

/** How poses combine, for a renderer that places nodes. */
export const space: Space<Pose> = { identity: Object.freeze({ x: 0, y: 0, angle: 0 }), compose, relative, lerp }
const own = placed(space)

/**
 * Put this node somewhere, relative to the node above it. The state it returns moves it.
 *
 * @category Places
 * @since 1.0.0-alpha.3
 */
export const place = (at: At): Effect.Effect<State<Pose>, never, Making> => own.place({ x: at.x, y: at.y, angle: at.angle ?? 0 })

/**
 * Put this node of a page where `pose` says. It is asked before each displayed frame, so it can follow what the game shows,
 * with `Node.between`, or what moves with `Node.frame`. While it says nothing, the node and those below it are not drawn.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node2D } from "arcadekit"
 *
 * class Clock extends Node.Service<Clock>()("Clock", {
 *   make: Effect.gen(function*() {
 *     const seconds = yield* Node.state(0)
 *     yield* Node.process(Effect.flatMap(Node.delta, dt => seconds.update(n => n + dt)))
 *     return { seconds: seconds.get }
 *   })
 * }) {}
 *
 * export class Hand extends Node.Service<Hand>()("Hand", {
 *   make: (clock: Node.Observed<typeof Clock>) =>
 *     Node2D.bind(Effect.map(Node.between(clock.seconds), seconds => ({ x: 100, y: 100, angle: seconds * Math.PI / 30 })))
 * }) {}
 * ```
 *
 * @category Places
 * @since 1.0.0-alpha.3
 */
export const bind = <R>(pose: Effect.Effect<At | undefined, never, R>): Effect.Effect<void, never, Making | OnPage | Deferred<R>> =>
  own.bind(Effect.map(pose, at => at && { x: at.x, y: at.y, angle: at.angle ?? 0 }))

/**
 * Where this node is, with everything that carries it. On a page the game node that it follows is part of that, and it is
 * where the node is drawn, between the last tick and this one.
 *
 * What a page scales with `Draw2D.item` is where it is drawn too, and its angle is the way its x axis points there. In a
 * game nothing has a scale.
 *
 * @category Places
 * @since 1.0.0-alpha.3
 */
export const pose: Reading<Pose> = own.pose

/**
 * Where another node is, by the `Node.self` of it. Nothing, once it is gone.
 *
 * A node of a page that follows a game node asks about nodes of that game, and gets where they are drawn. So a beam from
 * this node to its target goes to `Node2D.toLocal(target)`. Any other node asks about its own tree.
 *
 * @category Places
 * @since 1.0.0-alpha.3
 */
export const poseOf = (ref: Ref): Reading<Pose | undefined> => own.poseOf(ref)

/**
 * Where a point is as this node sees it, which is how the node has to draw it. So a beam to a target ends at
 * `Node2D.toLocal(target)`, with what {@link poseOf} says of the target. On a page this takes back what `Draw2D.item`
 * scales too, which {@link relative} cannot do. Nothing, while the node has no size.
 *
 * What {@link bind} is given can ask this and {@link pose}, and the node is then where it would be without that place and
 * without a scale of its own. So a gun can turn to its target.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node2D } from "arcadekit"
 * import { Draw2D } from "arcadekit/browser"
 *
 * export class Gun extends Node.Service<Gun>()("Gun", {
 *   make: Effect.fn(function*({ target }: { readonly target: Node.Ref }) {
 *     yield* Node2D.bind(Effect.gen(function*() {
 *       const there = yield* Node2D.poseOf(target), to = there && (yield* Node2D.toLocal(there))
 *       return to && { x: 10, y: 0, angle: Math.atan2(to.y, to.x - 10) }
 *     }))
 *     yield* Draw2D.Rect.add("Barrel", { x: 0, y: -2, width: 20, height: 4, fill: "gray" })
 *   })
 * }) {}
 * ```
 *
 * @category Places
 * @since 1.0.0-alpha.3
 */
export const toLocal = (point: Vec2): Reading<Vec2 | undefined> => localTo(space, point)
