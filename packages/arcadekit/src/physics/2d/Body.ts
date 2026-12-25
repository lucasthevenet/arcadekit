import * as Component from "../../ecs/Component.js"
import * as Field from "../../ecs/Field.js"
import { bodySchema, builders, solved } from "../internal/definition.js"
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
 * import { Body, Shape } from "arcadekit/physics/2d"
 *
 * export const Ball = Entity.make("Ball", {
 *   has: Body.parts(Body.dynamic({ shape: Shape.circle(0.25), ccd: true }))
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

/** What the solver is told about a body. A scene with one needs a `Physics2D` in its systems, or it does not compile. */
export const Config = solved("Physics2D.Body", schema, "2d")
export const Pose = Component.make("Physics2D.Pose", { x: Field.f32(), y: Field.f32(), angle: Field.f32(0) })
export const Velocity = Component.make("Physics2D.Velocity", { x: Field.f32(0), y: Field.f32(0), angular: Field.f32(0) })
export const Impulse = Component.make("Physics2D.Impulse", { x: Field.f32(0), y: Field.f32(0), angular: Field.f32(0) })

type Parts<B> = readonly [body: B, pose: typeof Pose, velocity: typeof Velocity, impulse: typeof Impulse]

/**
 * The parts of an entity with a body: `body`, `pose`, `velocity` and `impulse`. Spread the list into `has`. A spawn says
 * where it is, as `pose`. Give no definition when each entity has a body of its own, and the spawn says that too.
 *
 * @category Constructors
 * @since 1.0.0-alpha.4
 */
export function parts(): Parts<typeof Config>
export function parts(body: Definition): Parts<Component.Preset<typeof Config, "value">>
export function parts(body?: Definition): Parts<unknown> {
  return [body ? Config(body) : Config, Pose, Velocity, Impulse]
}
