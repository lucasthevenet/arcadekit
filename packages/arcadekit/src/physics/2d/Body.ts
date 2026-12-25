import * as Component from "../../ecs/Component.js"
import * as Field from "../../ecs/Field.js"
import * as Prefab from "../../ecs/Prefab.js"
import { bodySchema, builders } from "../internal/definition.js"
import { checkMotor, driver } from "../internal/joints.js"
import * as Shape from "./Shape.js"
import * as Joint from "./Joint.js"

export const schema = bodySchema(Shape.schema, Joint.schema)
export type Definition = typeof schema.Type
export type Options = Omit<Definition, "kind">

const make = builders(schema)
/**
 * Create a body that responds to forces, impulses and collisions. Use `Body.at` to provide its initial pose and velocity.
 *
 * @example
 * ```ts
 * import { Body, Shape } from "arcadekit/physics/2d"
 *
 * const ball = Body.dynamic({ shape: Shape.circle(0.25), ccd: true })
 * export const spawn = Body.at(ball, { x: 0, y: 3 })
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

/**
 * Give one joint of a body another motor, for example to move the target of a muscle on every tick. `joint` is its place
 * in `joints`. The body keeps its contacts. It throws when the body has no such joint, or the motor does not fit it.
 *
 * @example
 * ```ts
 * import { Body } from "arcadekit/physics/2d"
 *
 * export const raise = (flipper: Body.Definition) => Body.drive(flipper, { target: 0.5, strength: 40 })
 * ```
 *
 * @category Combinators
 * @since 1.0.0-alpha.3
 */
export const drive: (body: Definition, motor: Joint.Motor, joint?: number) => Definition = driver({
  revolute: checkMotor, prismatic: checkMotor
})

export const Config = Component.value("Physics2D.Body", schema)
export const Pose = Component.struct("Physics2D.Pose", { x: Field.f32(), y: Field.f32(), angle: Field.f32() })
export const Velocity = Component.struct("Physics2D.Velocity", { x: Field.f32(), y: Field.f32(), angular: Field.f32() })
export const Impulse = Component.struct("Physics2D.Impulse", { x: Field.f32(), y: Field.f32(), angular: Field.f32() })
export const parts = Object.freeze({ body: Config, pose: Pose, velocity: Velocity, impulse: Impulse })
export const prefab = Prefab.make("Physics2D.Body", parts)

export interface Initial {
  readonly x: number
  readonly y: number
  readonly angle?: number
  readonly vx?: number
  readonly vy?: number
  readonly angular?: number
}

/** Spawn data for the built-in prefab or a prefab composed with Body.parts. */
export function at(body: Definition, { x, y, angle = 0, vx = 0, vy = 0, angular = 0 }: Initial) {
  return {
    body,
    pose: { x, y, angle },
    velocity: { x: vx, y: vy, angular },
    impulse: { x: 0, y: 0, angular: 0 }
  }
}
