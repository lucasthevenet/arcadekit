import * as Component from "../ecs/Component.js"
import * as Field from "../ecs/Field.js"
import * as Prefab from "../ecs/Prefab.js"
import { bodySchema, builders } from "../internal/physics/definition.js"
import * as Shape from "./Shape.js"
import * as Joint from "./Joint.js"

export const schema = bodySchema(Shape.schema, Joint.schema)
export type Definition = typeof schema.Type
export type Options = Omit<Definition, "kind">

const make = builders(schema)
export const dynamic: (options: Options) => Definition = make.dynamic
export const fixed: (options: Options) => Definition = make.fixed
/** Velocity-controlled. A direct change to the pose teleports the body. */
export const kinematic: (options: Options) => Definition = make.kinematic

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
