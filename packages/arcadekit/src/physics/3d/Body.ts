import * as Component from "../../ecs/Component.js"
import * as Field from "../../ecs/Field.js"
import { bodySchema, builders, solved } from "../internal/definition.js"
import * as Quat from "../../math/Quat.js"
import * as Vec3 from "../../math/Vec3.js"
import * as Shape from "./Shape.js"
import * as Joint from "./Joint.js"

export const schema = bodySchema(Shape.schema, Joint.schema)
export type Definition = typeof schema.Type
export type Options = Omit<Definition, "kind">

const make = builders(schema)
/**
 * Create a body that responds to forces, impulses and collisions. `Body.parts` gives it to an entity.
 *
 * @example
 * ```ts
 * import { Entity } from "arcadekit"
 * import { Body, Shape } from "arcadekit/physics/3d"
 *
 * export const Ball = Entity.make("Ball", {
 *   has: Body.parts(Body.dynamic({ shape: Shape.sphere(0.25), ccd: true }))
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const dynamic: (options: Options) => Definition = make.dynamic
/**
 * Create stationary geometry such as a floor or a wall. Other bodies collide with it without moving it.
 *
 * @example
 * ```ts
 * import { Entity } from "arcadekit"
 * import { Body, Shape } from "arcadekit/physics/3d"
 *
 * export const Floor = Entity.make("Floor", {
 *   has: Body.parts(Body.fixed({ shape: Shape.box(20, 0.5, 20) }))
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const fixed: (options: Options) => Definition = make.fixed
/**
 * Create a velocity-controlled body for moving platforms. Setting its pose directly teleports it.
 *
 * @example
 * ```ts
 * import { Behavior, Entity, Field } from "arcadekit"
 * import { Body, Shape } from "arcadekit/physics/3d"
 *
 * const Shuttle = Behavior.make("Shuttle", {
 *   state: { turn: Field.timer(120), speed: Field.f32(2) },
 *   write: [Body.Velocity],
 *   on: {
 *     turn: ({ state }) => {
 *       state.speed = -state.speed
 *       state.turn = 120
 *     }
 *   },
 *   step: ({ state, velocity }) => { velocity.x = state.speed }
 * })
 * export const Lift = Entity.make("Lift", {
 *   has: [...Body.parts(Body.kinematic({ shape: Shape.box(2, 0.5, 2) })), Shuttle]
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const kinematic: (options: Options) => Definition = make.kinematic

const motionFields = {
  x: Field.f32(0), y: Field.f32(0), z: Field.f32(0),
  angularX: Field.f32(0), angularY: Field.f32(0), angularZ: Field.f32(0)
}

/** What the solver is told about a body. A scene with one needs a `Physics3D` in its systems, or it does not compile. */
export const Config = solved("Physics3D.Body", schema, "3d")
export const Pose = Component.make("Physics3D.Pose", {
  x: Field.f32(), y: Field.f32(), z: Field.f32(),
  qx: Field.f32(0), qy: Field.f32(0), qz: Field.f32(0), qw: Field.f32(1)
})
export const Velocity = Component.make("Physics3D.Velocity", motionFields)
export const Impulse = Component.make("Physics3D.Impulse", motionFields)

type Parts<B> = readonly [body: B, pose: typeof Pose, velocity: typeof Velocity, impulse: typeof Impulse]

/**
 * The parts of an entity with a body: `body`, `pose`, `velocity` and `impulse`. Spread the list into `has`. A spawn says
 * where it is, as `pose`. Give no definition when each entity has a body of its own, and the spawn says that too.
 *
 * @example
 * ```ts
 * import { Entity, Message, Scene } from "arcadekit"
 * import { Body, Physics3D, Shape } from "arcadekit/physics/3d"
 *
 * class Bounced extends Message.make("Bounced") {}
 * const Ball = Entity.make("Ball", {
 *   has: [...Body.parts(Body.dynamic({ shape: Shape.sphere(0.25) }))],
 *   accepts: [Physics3D.Touch],
 *   emits: [Bounced],
 *   on: { Touch: ({ emit }, { phase }) => { if (phase === "begin") emit(new Bounced()) } }
 * })
 *
 * const Yard = Scene.simulation({
 *   name: "Yard", entities: [Ball], systems: [Physics3D.define()], emits: [Bounced]
 * })
 * export const YardLogic = Yard.logic({
 *   init: ({ world }) => { world.spawn(Ball, { pose: Body.pose({ x: 0, y: 3, z: 0 }) }) }
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.4
 */
export function parts(): Parts<typeof Config>
export function parts(body: Definition): Parts<Component.Preset<typeof Config, "value">>
export function parts(body?: Definition): Parts<unknown> {
  return [body ? Config(body) : Config, Pose, Velocity, Impulse]
}

export type Pose = Component.Data<typeof Pose>
export type Motion = Component.Data<typeof Velocity>

/** Convert a position and orientation to a packed pose for a spawn or to teleport a body. */
export function pose({ x, y, z }: Vec3.Vec3, rotation: Quat.Quat = Quat.identity): Pose {
  const q = Quat.normalize(rotation)
  return { x, y, z, qx: q.x, qy: q.y, qz: q.z, qw: q.w }
}

export const rotation = (p: Pose): Quat.Quat => Quat.make(p.qx, p.qy, p.qz, p.qw)

/** The same six columns represent linear and angular velocity or a one-shot impulse. */
export function motion(linear: Vec3.Vec3 = Vec3.zero, angular: Vec3.Vec3 = Vec3.zero): Motion {
  return {
    x: linear.x, y: linear.y, z: linear.z,
    angularX: angular.x, angularY: angular.y, angularZ: angular.z
  }
}
