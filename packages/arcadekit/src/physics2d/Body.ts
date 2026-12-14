import * as Schema from "effect/Schema"
import * as Component from "../ecs/Component.js"
import * as Field from "../ecs/Field.js"
import * as Prefab from "../ecs/Prefab.js"
import { freeze } from "../internal/data.js"
import * as Shape from "./Shape.js"

const scalar = Schema.Finite.check(Schema.makeFilter(n => Number.isFinite(Math.fround(n))))
const nonnegative = scalar.check(Schema.isGreaterThanOrEqualTo(0))
export const schema = Schema.Struct({
  kind: Schema.Literals(["dynamic", "fixed", "kinematic"]),
  shape: Shape.schema,
  sensor: Schema.optionalKey(Schema.Boolean),
  groups: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff }))),
  density: Schema.optionalKey(scalar.check(Schema.isGreaterThan(0))),
  friction: Schema.optionalKey(nonnegative),
  restitution: Schema.optionalKey(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
  gravityScale: Schema.optionalKey(scalar),
  linearDamping: Schema.optionalKey(nonnegative),
  angularDamping: Schema.optionalKey(nonnegative),
  lockRotation: Schema.optionalKey(Schema.Boolean),
  ccd: Schema.optionalKey(Schema.Boolean),
  canSleep: Schema.optionalKey(Schema.Boolean)
})
export type Definition = typeof schema.Type
export type Options = Omit<Definition, "kind">
const check = Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })
const define = (kind: Definition["kind"]) => (options: Options): Definition =>
  freeze(check({ ...options, kind }))

export const dynamic = define("dynamic")
export const fixed = define("fixed")
/** Velocity-controlled. A direct change to the pose teleports the body. */
export const kinematic = define("kinematic")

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
