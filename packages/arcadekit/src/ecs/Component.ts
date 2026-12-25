import type * as Schema from "effect/Schema"
import type * as Field from "./Field.js"
import { type Free, named } from "./internal/names.js"
import { callable, stored } from "./internal/part.js"

export type Fields = Readonly<Record<string, Field.Field>>
type Codec = Schema.ConstraintCodec<unknown, unknown>

/** A part with values chosen in advance. `Given` names the fields nobody has to give any more. */
export interface Preset<C = Any, Given = unknown> {
  readonly kind: "Preset"
  readonly component: C
  readonly values: unknown
  readonly "~arcadekit/Given"?: Given
}

/** Several fields under names. */
export interface Struct<N extends string = string, F extends Fields = Fields> {
  readonly kind: "Struct"
  readonly name: N
  readonly fields: F
}
/** A mark, which an entity has or has not. */
export interface Tag<N extends string = string> {
  readonly kind: "Tag"
  readonly name: N
}
/** One value with a schema. */
export interface Value<N extends string = string, S extends Codec = Codec> {
  readonly kind: "Value"
  readonly name: N
  readonly schema: S
}

/** Whatever an entity can hold. A `Behavior` and an `Entity` are components too. */
export type Any = Struct | Tag | Value
export type Data<C> =
  C extends { readonly kind: "Struct"; readonly fields: infer F } ? { readonly [K in keyof F]: Field.Data<F[K]> } :
  C extends { readonly kind: "Value"; readonly schema: infer S extends Schema.Constraint } ? S["Type"] : true

/** A part with fields is a function too. `Spin({ rate: 3 })` is the same part with another value to start from. */
export interface Starting<F extends Fields> {
  <const V extends { readonly [K in keyof F]?: Field.Data<F[K]> }>(
    values: V & Record<Exclude<keyof V, keyof F>, never>
  ): Preset<this, keyof V>
}

/** The same for a component that is one value: `Open(false)` is `Open` with a value to start from. */
export interface Choosing<S extends Codec> {
  (value: S["Type"]): Preset<this, "value">
}

/** What `make` returns for a name and fields. */
export interface Component<N extends string, F extends Fields> extends Struct<N, F>, Starting<F> {
  /** The same fields under another name, so that an entity can have both. */
  readonly as: <const M extends string>(name: Free<M>) => Component<M, F>
}
/** What `make` returns for a name alone. */
export interface Mark<N extends string> extends Tag<N> {
  readonly as: <const M extends string>(name: Free<M>) => Mark<M>
}
/** What `value` returns. */
export interface Single<N extends string, S extends Codec> extends Value<N, S>, Choosing<S> {
  readonly as: <const M extends string>(name: Free<M>) => Single<M, S>
}

/** Only a rule can hear a timer, so only what has a rule can hold one. */
type Untimed<F> = {
  readonly [K in keyof F]: F[K] extends { readonly kind: "timer" }
    ? `${K & string} is a timer. Only the state of a behavior or an entity can have one` : unknown
}

/**
 * Declare one piece of what an entity holds, such as where it is. It has no rule of its own. A `Behavior` does.
 *
 * Several behaviors can read a component, so it is how they work together: one decides a velocity, and another moves by
 * it. State that only one behavior uses belongs in the `state` of that behavior.
 *
 * A rule, a row and a spawn call it by its name with a small first letter: `Position` is `position`. Without fields it is
 * a mark, which an entity has or has not. `Position({ x: 1 })` is the same component with another value to start from.
 *
 * @example
 * ```ts
 * import { Component, Entity, Field } from "arcadekit"
 *
 * export const Position = Component.make("Position", { x: Field.f32(), y: Field.f32() })
 * export const Health = Component.make("Health", { points: Field.i16(100) })
 * export const Goal = Component.make("Goal")
 *
 * export const Wall = Entity.make("Wall", { has: [Position, Health({ points: 500 })] })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.4
 */
export function make<const N extends string>(name: Free<N>): Mark<N>
export function make<const N extends string, const F extends Fields>(name: Free<N>, fields: F & Untimed<F>): Component<N, F>
export function make(name: string, fields?: Fields): Any {
  if (fields && Object.keys(fields).length === 0) throw new TypeError(`${name} has no fields. Leave them out for a mark`)
  for (const [field, { kind }] of Object.entries(fields ?? {})) {
    if (kind === "timer") {
      throw new TypeError(`${name}.${field} is a timer. Only the state of a behavior or an entity can have one`)
    }
  }
  const part = stored(named(name, "A component"), fields ?? {})
  return Object.freeze(Object.assign(part, { as: (other: string) => make(other as "Other", fields as Fields) }))
}

/**
 * Declare a component that is one value with a schema, such as the shape of a body. Replace the whole value to edit it.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { Component, Entity } from "arcadekit"
 *
 * export const Mood = Component.value("Mood", Schema.Literals(["calm", "angry"]))
 * export const Guard = Entity.make("Guard", { has: [Mood("calm")] })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function value<const N extends string, S extends Codec>(name: Free<N>, schema: S): Single<N, S> {
  const part = callable({ kind: "Value", name: named(name, "A component"), schema })
  return Object.freeze(Object.assign(part, { as: (other: string) => value(other as "Other", schema) })) as never
}
