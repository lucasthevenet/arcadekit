/** Numeric storage shared by packed components and system chunks. */
const types = {
  i8: Int8Array, u8: Uint8Array, i16: Int16Array, u16: Uint16Array,
  i32: Int32Array, u32: Uint32Array, f32: Float32Array, f64: Float64Array
} as const

export type Kind = keyof typeof types
export interface Field<K extends Kind = Kind> {
  readonly kind: K
  readonly array: typeof types[K]
}
export type Column<F extends Field = Field> = InstanceType<F["array"]>

function field<K extends Kind>(kind: K): Field<K> {
  return Object.freeze({ kind, array: types[kind] })
}

export const i8 = () => field("i8")
export const u8 = () => field("u8")
export const i16 = () => field("i16")
export const u16 = () => field("u16")
export const i32 = () => field("i32")
export const u32 = () => field("u32")
export const f32 = () => field("f32")
export const f64 = () => field("f64")
