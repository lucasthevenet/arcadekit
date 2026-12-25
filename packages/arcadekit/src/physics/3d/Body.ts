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
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const fixed: (options: Options) => Definition = make.fixed
/**
 * Create a velocity-controlled body for moving platforms. Setting its pose directly teleports it.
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
export const Config = solved(Component.value("Physics3D.Body", schema), "3d")
export const Pose = Component.make("Physics3D.Pose", {
  x: Field.f32(), y: Field.f32(), z: Field.f32(),
  qx: Field.f32(0), qy: Field.f32(0), qz: Field.f32(0), qw: Field.f32(1)
})
export const Velocity = Component.make("Physics3D.Velocity", motionFields)
export const Impulse = Component.make("Physics3D.Impulse", motionFields)

type Rest = {
  readonly pose: typeof Pose
  readonly velocity: typeof Velocity
  readonly impulse: typeof Impulse
}
const rest: Rest = { pose: Pose, velocity: Velocity, impulse: Impulse }

/**
 * The parts of an entity with a body: `body`, `pose`, `velocity` and `impulse`. Spread them into `has`. A spawn says
 * where it is, as `pose`. Give no definition when each entity has a body of its own, and the spawn says that too.
 *
 * @category Constructors
 * @since 1.0.0-alpha.4
 */
export function parts(): Rest & { readonly body: typeof Config }
export function parts(body: Definition): Rest & { readonly body: Component.Preset<typeof Config, "value"> }
export function parts(body?: Definition) {
  return { body: body ? Config.with(body) : Config, ...rest }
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
