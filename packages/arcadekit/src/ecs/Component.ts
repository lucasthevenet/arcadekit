import type * as Schema from "effect/Schema"
import type * as Field from "./Field.js"

export type Fields = Readonly<Record<string, Field.Field>>

/** A part with values chosen in advance. `Given` names the fields nobody has to give any more. */
export interface Preset<C extends Any = Any, Given = unknown> {
  readonly kind: "Preset"
  readonly component: C
  readonly values: unknown
  readonly "~arcadekit/Given"?: Given
}

export interface Struct<N extends string = string, F extends Fields = Fields> {
  readonly kind: "Struct"
  readonly name: N
  readonly fields: F
  /** The same component with other initial values, for the `has` of an entity. */
  with<const V extends { readonly [K in keyof F]?: Field.Data<F[K]> }>(
    values: V & Record<Exclude<keyof V, keyof F>, never>
  ): Preset<this, keyof V>
}
export interface Tag<N extends string = string> {
  readonly kind: "Tag"
  readonly name: N
}
export interface Value<N extends string = string, S extends Schema.ConstraintCodec<unknown, unknown> = Schema.ConstraintCodec<unknown, unknown>> {
  readonly kind: "Value"
  readonly name: N
  readonly schema: S
  /** The same component with an initial value, for the `has` of an entity. */
  with(value: S["Type"]): Preset<this, "value">
}

export type Any = Struct | Tag | Value
export type Data<C> =
  C extends { readonly kind: "Struct"; readonly fields: infer F } ? { readonly [K in keyof F]: Field.Data<F[K]> } :
  C extends { readonly kind: "Value"; readonly schema: infer S extends Schema.Constraint } ? S["Type"] : true

function named(name: string) {
  if (!name.trim()) throw new TypeError("A component needs a name")
  return name
}

function preset(this: Any, values: unknown): Preset {
  return Object.freeze({ kind: "Preset", component: this, values: Object.freeze(values) })
}

/** What `make` returns, also for a behavior and an entity, which are components with rules. */
export function stored(name: string, fields: Fields): Struct | Tag {
  return Object.keys(fields).length === 0
    ? { kind: "Tag", name: named(name) }
    : { kind: "Struct", name: named(name), fields: Object.freeze({ ...fields }), with: preset } as Struct
}

/**
 * Declare one piece of what an entity holds, such as where it is. It has no rule of its own. A `Behavior` does.
 *
 * Several behaviors can read a component, so it is how they work together: one decides a velocity, and another moves by
 * it. State that only one behavior uses belongs in the `state` of that behavior.
 *
 * Without fields it is a mark, which an entity has or has not.
 *
 * @example
 * ```ts
 * import { Component, Field } from "arcadekit"
 *
 * export const Position = Component.make("Position", { x: Field.f32(), y: Field.f32() })
 * export const Velocity = Component.make("Velocity", { x: Field.f32(0), y: Field.f32(0) })
 * export const Goal = Component.make("Goal")
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.4
 */
export function make<const N extends string>(name: N): Tag<N>
export function make<const N extends string, const F extends Fields>(name: N, fields: F): Struct<N, F>
export function make(name: string, fields?: Fields): Any {
  if (fields && Object.keys(fields).length === 0) throw new TypeError(`${name} has no fields. Leave them out for a mark`)
  return Object.freeze(stored(name, fields ?? {}))
}

/**
 * Declare a component that is one value with a schema, such as the shape of a body. Replace the whole value to edit it.
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function value<const N extends string, S extends Schema.ConstraintCodec<unknown, unknown>>(
  name: N, schema: S
): Value<N, S> {
  return Object.freeze({ kind: "Value", name: named(name), schema, with: preset }) as unknown as Value<N, S>
}
