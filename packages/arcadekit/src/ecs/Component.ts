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

/**
 * Store one typed column per field. Systems with write access can update the numeric fields of a row or its packed chunk directly.
 *
 * @example
 * ```ts
 * import { Component, Field } from "arcadekit/ecs"
 *
 * export const Position = Component.struct("Position", {
 *   x: Field.f32(),
 *   y: Field.f32()
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function struct<const N extends string, const F extends Fields>(name: N, fields: F): Struct<N, F> {
  if (!name.trim() || !Object.keys(fields).length) throw new TypeError("Expected a named, nonempty component")
  return Object.freeze({ kind: "Struct", name, fields: Object.freeze({ ...fields }) })
}

/**
 * Mark entity membership without allocating a value column. Use tags with a query's `with` and `without` filters.
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function tag<const N extends string>(name: N): Tag<N> {
  if (!name.trim()) throw new TypeError("Expected a tag name")
  return Object.freeze({ kind: "Tag", name })
}

/**
 * Describe sparse, immutable data with a schema. Replace the entire value to edit it.
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function value<const N extends string, S extends Schema.ConstraintCodec<unknown, unknown>>(
  name: N, schema: S
): Value<N, S> {
  if (!name.trim()) throw new TypeError("Expected a component name")
  return Object.freeze({ kind: "Value", name, schema })
}
