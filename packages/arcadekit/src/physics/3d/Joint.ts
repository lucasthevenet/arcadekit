import * as Schema from "effect/Schema"
import { anchors, builder, type motor, muscle, oneAxis, positive, scalar, spring as elastic } from "../internal/joints.js"
import * as Quat from "../../math/Quat.js"

const vector = Schema.Struct({ x: scalar, y: scalar, z: scalar })
const axis = vector.check(Schema.makeFilter(v =>
  Object.values(v).some(n => Math.fround(n) !== 0) || "Expected an axis that is not 0"))
const common = anchors(vector)
const ball = muscle(Quat.schema)
// Rapier rounds to f32 and drops a limit that leaves half a turn or more to each side.
const half = (n: number) => Math.fround(n) < Math.fround(Math.PI)
const swing = scalar.check(Schema.makeFilter(n => (n >= 0 && half(n)) || "Expected radians from 0 to below π"))
const twist = Schema.Tuple([scalar, scalar]).check(Schema.makeFilter(([lo, hi]) =>
  (lo <= hi && lo >= -Math.PI && hi <= Math.PI && half((hi - lo) / 2)) ||
  "Expected [lowest, highest] in radians within -π and π, less than a full turn apart"))
export const schema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("fixed"), ...common, rotation: Schema.optionalKey(Quat.schema) }),
  Schema.Struct({ kind: Schema.Literal("revolute"), ...common, axis, ...oneAxis }),
  Schema.Struct({ kind: Schema.Literal("prismatic"), ...common, axis, ...oneAxis }),
  Schema.Struct({
    kind: Schema.Literal("spherical"), ...common, axis: Schema.optionalKey(axis), rotation: Schema.optionalKey(Quat.schema),
    limits: Schema.optionalKey(Schema.Struct({ swing: Schema.optionalKey(swing), twist: Schema.optionalKey(twist) })),
    motor: Schema.optionalKey(ball)
  }),
  Schema.Struct({ kind: Schema.Literal("rope"), ...common, length: positive }),
  Schema.Struct({ kind: Schema.Literal("spring"), ...common, ...elastic })
])
export type Definition = typeof schema.Type
/**
 * A muscle in a ball joint. It pulls the body towards a pose.
 * - `target`: the turn from the rest pose, about the axes of the body itself. `Quat.identity` is the rest pose, and in
 *   the space of the parent the body aims for `Quat.multiply(rotation, target)`. The muscle takes the short way round
 *   and never aims past the `limits` of the joint.
 * - `strength`: the largest torque in N m. 0 leaves the joint limp. It counts for each of three axes on its own, one
 *   along the limb and two across it. A push between the two across the limb can meet up to 1.4 times as much.
 * - `stiffness`: the torque for each radian the joint is off. Left out it is `5 * strength`, so the muscle gives all it
 *   has when it is 0.2 radians off.
 * - `damping`: how much it resists motion, in N m for each radian per second. Left out it is `stiffness / 20`.
 *
 * A body can sleep while its motors stay the same. Use `Body.drive` to change one.
 *
 * @since 1.0.0-alpha.3
 */
export type Muscle = typeof ball.Type
/**
 * The motor of a joint. A hinge or a slider with a `speed` turns at that many radians per second, or moves at that many
 * metres per second. `factor` says how firmly it holds the speed.
 *
 * With a number as `target` it is a muscle instead. It pulls towards an angle in radians, or a position along the axis
 * in metres. An angle may be any number of turns. `strength`, `stiffness` and `damping` work as in `Muscle`, for a slider
 * in N, N per metre and N for each metre per second.
 *
 * @since 1.0.0-alpha.3
 */
export type Motor = typeof motor.Type | Muscle
const make = builder(schema)
export const fixed = make("fixed")
/**
 * A hinge about `axis`. `limits` are the lowest and the highest angle in radians, `motor` turns it.
 *
 * `axis` is the same direction in the space of both bodies, so at an angle of 0 both are turned alike. To put a wheel on
 * its axle, turn the cylinder as a part of a compound and leave the body as it is.
 *
 * A muscle takes the short way round. With limits that leave more than half a turn, that way can lead into a limit.
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const revolute = make("revolute")
/**
 * A slider along `axis`, which is the same direction in the space of both bodies. They stay turned alike. `limits` are
 * the lowest and the highest position in metres, `motor` moves it.
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const prismatic = make("prismatic")
/**
 * A ball joint, such as a hip or a shoulder. It turns every way unless it has limits.
 * - `axis`: the direction of the limb in the space of the body itself. Left out it is `Vec3.unitY`, as a capsule lies.
 * - `rotation`: the rotation of the body in the space of its parent at rest, as in `Joint.fixed`.
 * - `limits.swing`: how far the limb can tilt from rest in radians, from 0 to below π. It counts for the two axes across
 *   the limb on their own. Between them the limb reaches further: 42° for a swing of 30°, 78° for 60° and 109° for 90°.
 * - `limits.twist`: the lowest and the highest turn about `axis` in radians, within -π and π.
 * - `motor`: a muscle that holds a pose. A strong one can need two or four `substeps` in `Physics3D.define`.
 *
 * Set both limits. One that is left out is free, and a limb that is twisted far tilts less than `swing`. With a free
 * twist and a small `swing`, a muscle trembles when it aims at more than a quarter turn of twist. For a joint that turns
 * about one axis only, use `revolute`.
 *
 * @example
 * ```ts
 * import { Quat, Scalar, Vec3 } from "arcadekit/math"
 * import { Body, Joint, Shape } from "arcadekit/physics/3d"
 *
 * const torso = { index: 0, generation: 1 }
 * export const arm = Body.dynamic({
 *   shape: Shape.capsule(0.2, 0.05),
 *   joints: [Joint.spherical({
 *     parent: torso,
 *     parentAnchor: Vec3.make(0.2, 0.25, 0),
 *     anchor: Vec3.make(0, 0.15, 0),
 *     limits: { swing: Scalar.radians(80), twist: [-0.6, 0.6] },
 *     motor: { target: Quat.fromAxisAngle(Vec3.unitX, -0.5), strength: 85 }
 *   })]
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const spherical = make("spherical")
export const rope = make("rope")
export const spring = make("spring")
