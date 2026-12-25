import * as Schema from "effect/Schema"
import * as Component from "../../ecs/Component.js"
import * as Field from "../../ecs/Field.js"
import * as Prefab from "../../ecs/Prefab.js"
import { bodySchema, builders } from "../internal/definition.js"
import { checkMotor, driver, muscle, strict } from "../internal/joints.js"
import * as Quat from "../../math/Quat.js"
import * as Vec3 from "../../math/Vec3.js"
import * as Shape from "./Shape.js"
import * as Joint from "./Joint.js"

export const schema = bodySchema(Shape.fixedSchema, Joint.schema).check(
  Schema.makeFilter(({ kind, shape, sensor }) =>
    shape.kind !== "heightfield" || (kind === "fixed" && !sensor) || "Only a fixed body that is no sensor can be a height field")
)
export type Definition = typeof schema.Type
type Common = Omit<Definition, "kind" | "shape">
export type Options = Common & { readonly shape: Shape.Shape }
/** A fixed body can also be a height field, unless it is a sensor. */
export type FixedOptions = Options | (Omit<Common, "sensor"> & {
  readonly shape: Shape.Shape | Shape.Heightfield
  readonly sensor?: false
})

const make = builders(schema)
/**
 * Create a body that responds to forces, impulses and collisions. Use `Body.at` to provide its initial pose and velocity.
 *
 * @example
 * ```ts
 * import { Body, Shape } from "arcadekit/physics/3d"
 *
 * const ball = Body.dynamic({ shape: Shape.sphere(0.25), ccd: true })
 * export const spawn = Body.at(ball, { x: 0, y: 3, z: 0 })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const dynamic: (options: Options) => Definition = make.dynamic
/**
 * Create stationary geometry such as a floor, a wall or hills. Other bodies collide with it without moving it.
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const fixed: (options: FixedOptions) => Definition = make.fixed
/**
 * Create a velocity-controlled body for moving platforms. Setting its pose directly teleports it.
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const kinematic: (options: Options) => Definition = make.kinematic

/**
 * Give one joint of a body another motor, for example to move the target of a muscle on every tick. `joint` is its place
 * in `joints`. The body keeps its contacts. It throws when the body has no such joint, or the motor does not fit it.
 *
 * @example
 * ```ts
 * import { Quat, Vec3 } from "arcadekit/math"
 * import { Body } from "arcadekit/physics/3d"
 *
 * export const swing = (arm: Body.Definition, angle: number) =>
 *   Body.drive(arm, { target: Quat.fromAxisAngle(Vec3.unitX, angle), strength: 85 })
 * ```
 *
 * @category Combinators
 * @since 1.0.0-alpha.3
 */
export const drive: (body: Definition, motor: Joint.Motor, joint?: number) => Definition = driver<Joint.Motor>({
  revolute: checkMotor, prismatic: checkMotor, spherical: Schema.decodeUnknownSync(muscle(Quat.schema), strict)
})

const xyz = { x: Field.f32(), y: Field.f32(), z: Field.f32() }
const motionFields = { ...xyz, angularX: Field.f32(), angularY: Field.f32(), angularZ: Field.f32() }

export const Config = Component.value("Physics3D.Body", schema)
export const Pose = Component.struct("Physics3D.Pose", {
  ...xyz, qx: Field.f32(), qy: Field.f32(), qz: Field.f32(), qw: Field.f32()
})
export const Velocity = Component.struct("Physics3D.Velocity", motionFields)
export const Impulse = Component.struct("Physics3D.Impulse", motionFields)
export const parts = Object.freeze({ body: Config, pose: Pose, velocity: Velocity, impulse: Impulse })
export const prefab = Prefab.make("Physics3D.Body", parts)

export type Pose = Component.Data<typeof Pose>
export type Motion = Component.Data<typeof Velocity>

/** Convert a position and orientation to a packed pose for spawning or teleporting. */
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

export interface Initial extends Vec3.Vec3 {
  readonly rotation?: Quat.Quat
  readonly vx?: number
  readonly vy?: number
  readonly vz?: number
  readonly angular?: Vec3.Vec3
}

/** Spawn data for the built-in prefab or one composed with Body.parts. */
export function at(body: Definition, initial: Initial): {
  body: Definition
  pose: Pose
  velocity: Motion
  impulse: Motion
} {
  const { rotation, vx = 0, vy = 0, vz = 0, angular } = initial
  return {
    body, pose: pose(initial, rotation),
    velocity: motion({ x: vx, y: vy, z: vz }, angular), impulse: motion()
  }
}
