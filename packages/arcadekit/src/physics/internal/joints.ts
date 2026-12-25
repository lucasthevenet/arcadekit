import * as Schema from "effect/Schema"
import { freeze } from "../../internal/data.js"
import { entityRef } from "../Physics.js"

export const scalar = Schema.Finite.check(Schema.makeFilter(n => Number.isFinite(Math.fround(n))))
export const positive = scalar.check(Schema.makeFilter(n => Math.fround(n) > 0))
const nonnegative = scalar.check(Schema.isGreaterThanOrEqualTo(0))
export const spring = { length: nonnegative, stiffness: positive, damping: nonnegative }
export const muscle = <T extends Schema.Top>(target: T) => Schema.Struct({
  target, strength: nonnegative, stiffness: Schema.optionalKey(nonnegative), damping: Schema.optionalKey(nonnegative)
})
/** The motor of a joint with one free axis. */
export const motor = Schema.Union([Schema.Struct({ speed: scalar, factor: positive }), muscle(scalar)])
export const drive = {
  limits: Schema.optionalKey(Schema.Tuple([scalar, scalar]).check(Schema.makeFilter(([lo, hi]) => lo <= hi))),
  motor: Schema.optionalKey(motor)
}
export function anchors<V extends Schema.Top>(vector: V) {
  return {
    parent: entityRef, parentAnchor: Schema.optionalKey(vector), anchor: Schema.optionalKey(vector),
    contacts: Schema.optionalKey(Schema.Boolean)
  }
}

const strict = { onExcessProperty: "error" } as const
export function builder<A extends { readonly kind: string }>(schema: Schema.Codec<A>) {
  const decode = Schema.decodeUnknownSync(schema, strict)
  return <K extends A["kind"]>(kind: K) => (options: Omit<Extract<A, { kind: K }>, "kind">) =>
    freeze(decode({ ...options, kind })) as Extract<A, { kind: K }>
}

/** Replace the motor of one joint. The rest of the body has been checked before, so only the motor is checked. */
export function driver<M>(motors: Readonly<Record<string, Schema.Codec<M>>>) {
  const checks = new Map(Object.entries(motors).map(([kind, schema]) => [kind, Schema.decodeUnknownSync(schema, strict)]))
  return <B extends { readonly joints?: readonly { readonly kind: string }[] }>(body: B, motor: M, joint = 0): B => {
    const { joints = [] } = body
    const old = joints[joint]
    if (!old) throw new RangeError(`The body has no joint ${joint}`)
    const check = checks.get(old.kind)
    if (!check) throw new TypeError(`A ${old.kind} joint takes no motor`)
    const driven = { ...old, motor: check(motor) }
    return freeze({ ...body, joints: joints.map((j, i) => i === joint ? driven : j) })
  }
}
