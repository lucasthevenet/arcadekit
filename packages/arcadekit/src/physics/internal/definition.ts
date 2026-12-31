import * as Schema from "effect/Schema"
import { freeze } from "../../internal/data.js"

const scalar = Schema.Finite.check(Schema.makeFilter(n => Number.isFinite(Math.fround(n))))
const nonnegative = scalar.check(Schema.isGreaterThanOrEqualTo(0))

/** How a surface meets another one. */
export const surface = {
  groups: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff }))),
  friction: Schema.optionalKey(nonnegative),
  restitution: Schema.optionalKey(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })))
}

export function bodySchema<S extends Schema.Top, J extends Schema.Top>(shape: S, joint: J) {
  return Schema.Struct({
    kind: Schema.Literals(["dynamic", "fixed", "kinematic"]),
    shape,
    joints: Schema.optionalKey(Schema.Array(joint)),
    sensor: Schema.optionalKey(Schema.Boolean),
    ...surface,
    density: Schema.optionalKey(scalar.check(Schema.isGreaterThan(0))),
    gravityScale: Schema.optionalKey(scalar),
    linearDamping: Schema.optionalKey(nonnegative),
    angularDamping: Schema.optionalKey(nonnegative),
    lockRotation: Schema.optionalKey(Schema.Boolean),
    ccd: Schema.optionalKey(Schema.Boolean),
    canSleep: Schema.optionalKey(Schema.Boolean)
  })
}

/** `Omit` for each member of a union. */
type Without<B, K extends PropertyKey> = B extends unknown ? Omit<B, K> : never

export function builders<B extends { readonly kind: "dynamic" | "fixed" | "kinematic" }>(schema: Schema.Codec<B>) {
  const check = Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })
  const define = (kind: B["kind"]) => (options: Without<B, "kind">): B => freeze(check({ ...options, kind }))
  return { dynamic: define("dynamic"), fixed: define("fixed"), kinematic: define("kinematic") }
}

export function validate(gravity: readonly number[], substeps: number) {
  if (!Number.isSafeInteger(substeps) || substeps < 1 || substeps > 64) throw new RangeError("Expected 1 to 64 substeps")
  if (!gravity.every(n => Number.isFinite(n) && Number.isFinite(Math.fround(n)))) {
    throw new RangeError("Expected finite gravity")
  }
}
