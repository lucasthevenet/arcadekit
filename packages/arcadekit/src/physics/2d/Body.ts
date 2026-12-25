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
 * @example
 * ```ts
 * import { Entity } from "arcadekit"
 * import { Body, Shape } from "arcadekit/physics/2d"
 *
 * export const Floor = Entity.make("Floor", {
 *   has: Body.parts(Body.fixed({ shape: Shape.box(20, 0.5) }))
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
 * import { Body, Shape } from "arcadekit/physics/2d"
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
 *   has: [...Body.parts(Body.kinematic({ shape: Shape.box(2, 0.5) })), Shuttle]
 * })
 * ```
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
 * @example
 * ```ts
 * import { Entity, Message, Scene } from "arcadekit"
 * import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
 *
 * class Bounced extends Message.make("Bounced") {}
 * const Ball = Entity.make("Ball", {
 *   has: [...Body.parts(Body.dynamic({ shape: Shape.circle(0.25) }))],
 *   accepts: [Physics2D.Touch],
 *   emits: [Bounced],
 *   on: { Touch: ({ emit }, { phase }) => { if (phase === "begin") emit(new Bounced()) } }
 * })
 *
 * const Yard = Scene.simulation({
 *   name: "Yard", entities: [Ball], systems: [Physics2D.define()], emits: [Bounced]
 * })
 * export const YardLogic = Yard.logic({
 *   init: ({ world }) => { world.spawn(Ball, { pose: { x: 0, y: 3 } }) }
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
