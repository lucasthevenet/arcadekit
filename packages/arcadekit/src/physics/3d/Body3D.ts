/**
 * Bodies as nodes. `Body3D.make` turns the node that is being made into a body, as `extends RigidBody3D` does in Godot.
 *
 * The program that runs the game provides the solver once, as a layer. A game with a body does not compile without it.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Session } from "arcadekit"
 * import { Body, Body3D, Shape } from "arcadekit/physics/3d"
 * import { Jolt3D } from "@arcadekit/jolt/3d"
 *
 * class Ball extends Node.Service<Ball>()("Ball", {
 *   make: Effect.gen(function*() {
 *     yield* Body3D.setup({ gravity: { x: 0, y: -20, z: 0 } })
 *     const body = yield* Body3D.make(Body.dynamic({ shape: Shape.sphere(0.5) }), { x: 0, y: 8, z: 0 })
 *     return { pose: body.pose.get }
 *   })
 * }) {}
 *
 * export const program = Effect.gen(function*() {
 *   const session = yield* Session.run(Node.simulation(Ball))
 *   yield* session.tick()
 * }).pipe(Effect.provide(Jolt3D.layer))
 * ```
 */
import type * as Effect from "effect/Effect"
import type * as Entity from "../../ecs/Entity.js"
import type { Ref } from "../../internal/node/cell.js"
import type { Live, Making } from "../../internal/node/tree.js"
import * as Lands from "../../land/ground.js"
import * as Quat from "../../math/Quat.js"
import { type At, type Pose, space } from "../../Node3D.js"
import { meets, wayTo } from "../internal/missing.js"
import * as Nodes from "../internal/nodes.js"
import * as Body from "./Body.js"
import * as Physics3D from "./Physics3D.js"
import type * as Shape from "./Shape.js"

export type { Filter } from "../internal/nodes.js"

/** How a body moves: metres and radians per second. */
export interface Velocity {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly angularX: number
  readonly angularY: number
  readonly angularZ: number
}
type Vector = Physics3D.Vector

/** A body that moves by itself, whatever node it is under. */
export interface Rigid extends Nodes.Rigid<Body.Definition, Vector, Pose, Velocity> {}
/** A shape that notices bodies and stops none. */
export interface Area extends Nodes.Area<Pose> {}
export type Hit = Nodes.Hit<Vector>
export type Slide = Nodes.Slide<Vector>
export type SlideOptions = Nodes.SlideOptions<Vector>

const still: Velocity = Object.freeze(Body.motion())
const kit = Nodes.bodies<
  Physics3D.Settings, Body.Definition, Vector, Pose, Shape.Solid, Velocity, Physics3D.Pose, Physics3D.Engine
>({
  dimension: 3, engine: Physics3D.Engine, settings: Physics3D.settingsOf(), schema: Body.schema, space, still,
  flat: ({ x, y, z, rotation: q }) => ({ x, y, z, qx: q.x, qy: q.y, qz: q.z, qw: q.w }),
  // The solver's own numbers. Normalizing them again would move a body that sleeps.
  pose: ({ x, y, z, qx, qy, qz, qw }) => ({ x: x!, y: y!, z: z!, rotation: { x: qx!, y: qy!, z: qz!, w: qw! } }),
  lands: { of: Lands.groundOf, same: Lands.same, save: Lands.save, load: Lands.load }, missing: { meets, wayTo }
})

/**
 * Say how the physics of the game works. Only the root of the game does, before it adds a body. Without it, gravity is
 * 9.81 downwards.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const setup = (options: Physics3D.Options): Effect.Effect<void, never, Making | Physics3D.Engine> =>
  kit.configure(Physics3D.settingsOf(options))

/**
 * Make this node a body. Its pose is that in the game, and the nodes below it go where it goes. It is not carried by the
 * node above it.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function make(definition: Body.Definition, at: Body.Initial): Effect.Effect<Rigid, never, Making | Physics3D.Engine> {
  const { x, y, z, rotation = Quat.identity, vx = 0, vy = 0, vz = 0, angular } = at
  return kit.rigid(definition, { x, y, z, rotation: Quat.normalize(rotation) }, Body.motion({ x: vx, y: vy, z: vz }, angular))
}

/**
 * Make this node an area: a shape that notices the bodies in it and stops none of them. It is placed relative to the
 * node above, so the reach of an enemy goes where the enemy goes.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const area = (
  options: { readonly shape: Shape.Solid; readonly groups?: number }, at: At = { x: 0, y: 0, z: 0 }
): Effect.Effect<Area, never, Making | Physics3D.Engine> =>
  kit.area(Body.kinematic({ ...options, sensor: true }), { x: at.x, y: at.y, z: at.z, rotation: at.rotation ?? Quat.identity })

/** What a ray meets first, as of the last tick. */
export const raycast = kit.queries.raycast
/** What a shape meets first when it moves in a direction. */
export const castShape = kit.queries.castShape
/** The bodies that touch a shape. */
export const overlap = kit.queries.overlap
/** The bodies that hold a point. */
export const point = kit.queries.point

/**
 * Let the match have physics in space, also without a body.
 *
 * @internal
 */
export const used = (node: Live): void => kit.used(node)

/** The body of a node, as a joint names the body it holds on to. */
export const entity = (node: Ref): Entity.Ref => Nodes.entityOf(node)
