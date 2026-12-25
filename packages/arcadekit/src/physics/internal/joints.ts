import * as Schema from "effect/Schema"
import { freeze } from "../../internal/data.js"
import { Id as EntityId } from "../../ecs/Id.js"

export const scalar = Schema.Finite.check(Schema.makeFilter(n => Number.isFinite(Math.fround(n))))
export const positive = scalar.check(Schema.makeFilter(n => Math.fround(n) > 0))
export const spring = {
  length: scalar.check(Schema.isGreaterThanOrEqualTo(0)),
  stiffness: positive, damping: scalar.check(Schema.isGreaterThanOrEqualTo(0))
}
export const drive = {
  limits: Schema.optionalKey(Schema.Tuple([scalar, scalar]).check(Schema.makeFilter(([lo, hi]) => lo <= hi))),
  motor: Schema.optionalKey(Schema.Struct({ speed: scalar, factor: positive }))
}
export function anchors<V extends Schema.Top>(vector: V) {
  return {
    parent: EntityId, parentAnchor: Schema.optionalKey(vector), anchor: Schema.optionalKey(vector),
    contacts: Schema.optionalKey(Schema.Boolean)
  }
}

export function builder<A extends { readonly kind: string }>(schema: Schema.Codec<A>) {
  const decode = Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })
  return <K extends A["kind"]>(kind: K) => (options: Omit<Extract<A, { kind: K }>, "kind">) =>
    freeze(decode({ ...options, kind })) as Extract<A, { kind: K }>
}
