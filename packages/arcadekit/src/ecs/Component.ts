import type * as Schema from "effect/Schema"
import type * as Field from "./Field.js"

export type Fields = Readonly<Record<string, Field.Field>>
export interface Struct<N extends string = string, F extends Fields = Fields> {
  readonly kind: "Struct"
  readonly name: N
  readonly fields: F
}
export interface Tag<N extends string = string> {
  readonly kind: "Tag"
  readonly name: N
}
export interface Value<N extends string = string, S extends Schema.ConstraintCodec<unknown, unknown> = Schema.ConstraintCodec<unknown, unknown>> {
  readonly kind: "Value"
  readonly name: N
  readonly schema: S
}

export type Any = Struct | Tag | Value
export type Data<C extends Any> =
  C extends Struct ? { readonly [K in keyof C["fields"]]: number } :
  C extends Value ? C["schema"]["Type"] : true

/** One typed column per field. */
export function struct<const N extends string, const F extends Fields>(name: N, fields: F): Struct<N, F> {
  if (!name.trim() || !Object.keys(fields).length) throw new TypeError("Expected a named, nonempty component")
  return Object.freeze({ kind: "Struct", name, fields: Object.freeze({ ...fields }) })
}

/** Presence alone is significant. */
export function tag<const N extends string>(name: N): Tag<N> {
  if (!name.trim()) throw new TypeError("Expected a tag name")
  return Object.freeze({ kind: "Tag", name })
}

/** Sparse, immutable data. Replace a value as a unit to edit it. */
export function value<const N extends string, S extends Schema.ConstraintCodec<unknown, unknown>>(
  name: N, schema: S
): Value<N, S> {
  if (!name.trim()) throw new TypeError("Expected a component name")
  return Object.freeze({ kind: "Value", name, schema })
}
