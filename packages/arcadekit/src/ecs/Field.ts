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
  bool: Uint8Array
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

export const i8 = packed<"i8", number>("i8")
export const u8 = packed<"u8", number>("u8")
export const i16 = packed<"i16", number>("i16")
export const u16 = packed<"u16", number>("u16")
export const i32 = packed<"i32", number>("i32")
export const u32 = packed<"u32", number>("u32")
export const f32 = packed<"f32", number>("f32")
export const f64 = packed<"f64", number>("f64")
/** On or off. It is packed as one byte. */
export const bool = packed<"bool", boolean>("bool")

/**
 * What no number holds: a name, a mode, a list. The value is frozen, so replace it to change it. It is not packed, so a
 * chunk does not have it.
 */
export function value<S extends Schema.ConstraintCodec<unknown, unknown>>(schema: S): Field<"value", S["Type"], undefined>
export function value<S extends Schema.ConstraintCodec<unknown, unknown>>(
  schema: S, initial: NoInfer<S["Type"]>
): Field<"value", S["Type"], S["Type"]>
export function value(schema: Schema.ConstraintCodec<unknown, unknown>, initial?: unknown): Field<"value"> {
  return Object.freeze({ kind: "value", schema, initial })
}

const target = Schema.NullOr(Id)
/** Another entity, or `null`. What it holds may be gone by the time a rule reads it, and `$.get` then says `undefined`. */
export const entity = (): Field<"value", Id | null, Id | null> => value(target, null)
