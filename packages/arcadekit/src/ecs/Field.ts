/**
 * One field of a component. Numbers and booleans are stored in packed columns. Anything else has a schema.
 *
 * A field with an initial value may be left out when an entity is spawned. A field without one has to be given, by the
 * entity's definition or by whoever spawns it.
 */
import * as Schema from "effect/Schema"
import { Id } from "./Id.js"

const arrays = {
  i8: Int8Array, u8: Uint8Array, i16: Int16Array, u16: Uint16Array,
  i32: Int32Array, u32: Uint32Array, f32: Float32Array, f64: Float64Array,
  bool: Uint8Array, timer: Uint32Array
} as const

export type Packed = keyof typeof arrays
export type Kind = Packed | "value"

/** `Initial` is `undefined` for a field that has to be given. */
export interface Field<K extends Kind = Kind, A = any, Initial = unknown> {
  readonly kind: K
  readonly initial: Initial
  readonly schema?: Schema.ConstraintCodec<unknown, unknown>
  readonly "~arcadekit/Field"?: A
}
export type Data<F> = F extends Field<Kind, infer A> ? A : never
/** The column a chunk hands out. A boolean is 0 or 1 there. */
export type Column<K extends Packed = Packed> = InstanceType<typeof arrays[K]>

export const arrayOf = (kind: Packed): new (length: number) => Column => arrays[kind]

interface Make<K extends Packed, A> {
  (): Field<K, A, undefined>
  (initial: A): Field<K, A, A>
}
const packed = <K extends Packed, A>(kind: K) =>
  ((initial?: A) => Object.freeze({ kind, initial })) as Make<K, A>

/**
 * A whole number of 8 bits, from -128 to 127.
 *
 * The number fields differ in what they can hold: `u` starts at zero, `i` goes below it, and `f` has a fraction. A rule
 * that sets a number which does not fit fails there. Only a `chunk` works with the bare column, which cuts it off.
 *
 * @example
 * ```ts
 * import { Component, Field } from "arcadekit"
 *
 * export const Position = Component.make("Position", { x: Field.f32(), y: Field.f32() })
 * export const Purse = Component.make("Purse", { coins: Field.u16(0), debt: Field.i32(0) })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const i8 = packed<"i8", number>("i8")
/** A whole number from 0 to 255. */
export const u8 = packed<"u8", number>("u8")
/** A whole number from -32768 to 32767. */
export const i16 = packed<"i16", number>("i16")
/** A whole number from 0 to 65535. */
export const u16 = packed<"u16", number>("u16")
/** A whole number of 32 bits. */
export const i32 = packed<"i32", number>("i32")
/** A whole number of 32 bits that is not below zero. */
export const u32 = packed<"u32", number>("u32")
/** A number with a fraction, in 32 bits. This is the field for a place, a speed or an angle. */
export const f32 = packed<"f32", number>("f32")
/** A number with a fraction, in 64 bits, as JavaScript has it. */
export const f64 = packed<"f64", number>("f64")
/**
 * On or off. It is packed as one byte.
 *
 * @example
 * ```ts
 * import { Behavior, Field } from "arcadekit"
 *
 * export const Lamp = Behavior.make("Lamp", {
 *   state: { lit: Field.bool(false) },
 *   every: 30,
 *   step: ({ state }) => { state.lit = !state.lit }
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const bool = packed<"bool", boolean>("bool")

interface Timer {
  (): Field<"timer", number, undefined>
  (ticks: number): Field<"timer", number, number>
}
/**
 * Ticks that are left, in the `state` of a behavior or an entity. It counts down by one on every tick. When it reaches 0,
 * the handler of that name in `on` runs, if there is one. Set it to start or restart it, and set it to 0 to stop it.
 *
 * A timer that is set to 60 on some tick ends 60 ticks later, whoever sets it. `Field.timer(0)` waits until somebody
 * does, and `Field.timer()` has to be given when the entity is spawned.
 *
 * @example
 * ```ts
 * import { Behavior, Field } from "arcadekit"
 *
 * export const Fuse = Behavior.make("Fuse", {
 *   state: { left: Field.timer(120) },
 *   on: { left: ({ despawn }) => despawn() }
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.4
 */
export const timer = ((ticks?: number) => {
  if (ticks !== undefined && (!Number.isSafeInteger(ticks) || ticks < 0)) {
    throw new RangeError(`A timer counts whole ticks, not ${ticks}`)
  }
  return Object.freeze({ kind: "timer", initial: ticks })
}) as Timer

/**
 * What no number holds: a name, a mode, a list. The value is frozen, so replace it to change it. It is not packed, so a
 * chunk does not have it.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { Behavior, Field } from "arcadekit"
 *
 * export const Mood = Behavior.make("Mood", {
 *   state: { now: Field.value(Schema.Literals(["calm", "angry"]), "calm"), left: Field.timer(0) },
 *   on: { left: ({ state }) => { state.now = "calm" } }
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function value<S extends Schema.ConstraintCodec<unknown, unknown>>(schema: S): Field<"value", S["Type"], undefined>
export function value<S extends Schema.ConstraintCodec<unknown, unknown>>(
  schema: S, initial: NoInfer<S["Type"]>
): Field<"value", S["Type"], S["Type"]>
export function value(schema: Schema.ConstraintCodec<unknown, unknown>, initial?: unknown): Field<"value"> {
  return Object.freeze({ kind: "value", schema, initial })
}

const target = Schema.NullOr(Id)
/**
 * Another entity, or `null`. What it holds may be gone by the time a rule reads it, and `$.get` then says `undefined`.
 *
 * @example
 * ```ts
 * import { Behavior, Component, Field } from "arcadekit"
 *
 * const Position = Component.make("Position", { x: Field.f32(0) })
 * export const Follow = Behavior.make("Follow", {
 *   state: { target: Field.entity() },
 *   write: [Position],
 *   step: ({ state, position, get }) => {
 *     const target = state.target && get(state.target, Position)
 *     if (target) position.x = target.x
 *   }
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.4
 */
export const entity = (): Field<"value", Id | null, Id | null> => value(target, null)
