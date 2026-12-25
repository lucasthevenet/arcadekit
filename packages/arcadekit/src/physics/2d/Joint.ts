import * as Schema from "effect/Schema"
import { anchors, builder, type motor, oneAxis, positive, scalar, spring as elastic } from "../internal/joints.js"

const vector = Schema.Struct({ x: scalar, y: scalar })
const axis = vector.check(Schema.makeFilter(v =>
  Object.values(v).some(n => Math.fround(n) !== 0) || "Expected an axis that is not 0"))
const common = anchors(vector)
export const schema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("fixed"), ...common, rotation: Schema.optionalKey(scalar) }),
  Schema.Struct({ kind: Schema.Literal("revolute"), ...common, ...oneAxis }),
  Schema.Struct({ kind: Schema.Literal("prismatic"), ...common, axis, ...oneAxis }),
  Schema.Struct({ kind: Schema.Literal("rope"), ...common, length: positive }),
  Schema.Struct({ kind: Schema.Literal("spring"), ...common, ...elastic })
])
export type Definition = typeof schema.Type
/**
 * The motor of a hinge or a slider. One with a `speed` turns the hinge at that many radians per second, or moves the
 * slider at that many metres per second. `factor` says how firmly it holds the speed.
 *
 * One with a `target` is a muscle. It pulls towards an angle in radians, or a position along the axis in metres. An
 * angle may be any number of turns. The muscle takes the short way round and never aims past the `limits` of the joint.
 * - `strength`: the largest torque in N m, or the largest force in N for a slider. 0 leaves the joint limp.
 * - `stiffness`: the pull for each radian or metre the joint is off. Left out it is `5 * strength`, so the muscle gives
 *   all it has when it is 0.2 off.
 * - `damping`: how much it resists motion, for each radian or metre per second. Left out it is `stiffness / 20`.
 *
 * A body can sleep while its motors stay the same. Use `Body.drive` to change one.
 *
 * @since 1.0.0-alpha.3
 */
export type Motor = typeof motor.Type
const make = builder(schema)
export const fixed = make("fixed")
/**
 * A hinge about the anchors. `limits` are the lowest and the highest angle in radians, `motor` turns it.
 *
 * @example
 * ```ts
 * import { Joint } from "arcadekit/physics/2d"
 *
 * const parent = { index: 0, generation: 1 }
 * // A flipper that holds its angle with at most 40 N m.
 * export const flipper = Joint.revolute({ parent, limits: [-0.5, 0.5], motor: { target: -0.5, strength: 40 } })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const revolute = make("revolute")
/**
 * A slider along `axis`. `limits` are the lowest and the highest position in metres, `motor` moves it.
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const prismatic = make("prismatic")
export const rope = make("rope")
export const spring = make("spring")
