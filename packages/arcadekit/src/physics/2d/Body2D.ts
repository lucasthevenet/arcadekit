/**
 * Bodies as nodes. `Body2D.make` turns the node that is being made into a body, as `extends RigidBody2D` does in Godot.
 *
 * The program that runs the game provides the solver once, as a layer. A game with a body does not compile without it.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Session } from "arcadekit"
 * import { Body, Body2D, Shape } from "arcadekit/physics/2d"
 * import { Rapier2D } from "@arcadekit/rapier/2d"
 *
 * class Ball extends Node.Service<Ball>()("Ball", {
 *   make: Effect.fnUntraced(function*() {
 *     yield* Body2D.setup({ gravity: { x: 0, y: -20 } })
 *     const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.5) }), { x: 0, y: 8 })
 *     return { pose: body.pose.get }
 *   })
 * }) {}
 *
 * export const program = Effect.gen(function*() {
 *   const session = yield* Session.run(Session.local(Node.simulation(Ball)))
 *   yield* session.tick()
 * }).pipe(Effect.provide(Rapier2D.layer))
 * ```
 */
import type * as Effect from "effect/Effect"
import type * as Entity from "../../ecs/Entity.js"
import type { Ref } from "../../internal/node/cell.js"
import type { Making } from "../../internal/node/tree.js"
import { type At, type Pose, space } from "../../Node2D.js"
import * as Nodes from "../internal/nodes.js"
import * as Body from "./Body.js"
import * as Physics2D from "./Physics2D.js"
import type * as Shape from "./Shape.js"

export type { Filter } from "../internal/nodes.js"

/** How a body moves: metres and radians per second. */
export interface Velocity {
  readonly x: number
  readonly y: number
  readonly angular: number
}
type Vector = Physics2D.Vector

/** A body that moves by itself, whatever node it is under. */
export interface Rigid extends Nodes.Rigid<Body.Definition, Vector, Pose, Velocity> {}
/** A shape that notices bodies and stops none. */
export interface Area extends Nodes.Area<Pose> {}
export type Hit = Nodes.Hit<Vector>
export type Slide = Nodes.Slide<Vector>
export type SlideOptions = Nodes.SlideOptions<Vector>

const still: Velocity = Object.freeze({ x: 0, y: 0, angular: 0 })
const kit = Nodes.bodies<
  Physics2D.Settings, Body.Definition, Vector, Pose, Shape.Shape, Velocity, Physics2D.Pose, Physics2D.Engine
>({
  dimension: 2, engine: Physics2D.Engine, settings: Physics2D.settingsOf(), schema: Body.schema, space, still,
  flat: ({ x, y, angle }) => ({ x, y, angle }),
  pose: ({ x, y, angle }) => ({ x: x!, y: y!, angle: angle! })
})

/**
 * Say how the physics of the game works. Only the root of the game does, before it adds a body. Without it, gravity is
 * 9.81 downwards.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const setup = (options: Physics2D.Options): Effect.Effect<void, never, Making | Physics2D.Engine> =>
  kit.configure(Physics2D.settingsOf(options))

/**
 * Make this node a body. Its pose is that in the game, and the nodes below it go where it goes. It is not carried by the
 * node above it.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function make(definition: Body.Definition, at: Body.Initial): Effect.Effect<Rigid, never, Making | Physics2D.Engine> {
  const { x, y, angle = 0, vx = 0, vy = 0, angular = 0 } = at
  return kit.rigid(definition, { x, y, angle }, { x: vx, y: vy, angular })
}

/**
 * Make this node an area: a shape that notices the bodies in it and stops none of them. It is placed relative to the
 * node above, so the reach of an enemy goes where the enemy goes.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const area = (
  options: { readonly shape: Shape.Shape; readonly groups?: number }, at: At = { x: 0, y: 0 }
): Effect.Effect<Area, never, Making | Physics2D.Engine> =>
  kit.area(Body.kinematic({ ...options, sensor: true }), { x: at.x, y: at.y, angle: at.angle ?? 0 })

/** What a ray meets first, as of the last tick. */
export const raycast = kit.queries.raycast
/** What a shape meets first when it moves in a direction. */
export const castShape = kit.queries.castShape
/** The bodies that touch a shape. */
export const overlap = kit.queries.overlap
/** The bodies that hold a point. */
export const point = kit.queries.point

/** The body of a node, as a joint names the body it holds on to. */
export const entity = (node: Ref): Entity.Ref => Nodes.entityOf(node)
