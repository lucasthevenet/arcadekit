import type { Group, Kind, Kinds, Three } from "./types.js"

type Vector = ArrayLike<number> | { readonly x: number; readonly y: number; readonly z?: number; readonly w?: number }
/** Puts a value into its place. Both arrays are the same bytes, and `at` counts in numbers. */
type Write<T> = (floats: Float32Array, words: Uint32Array, at: number, value: T) => void
/** Values by name. They come from the page, whose types have checked them. */
export type Values = Readonly<Record<string, never>>

export const three = (v: Three) => "x" in v ? [v.x, v.y, v.z] as const : v

const curve = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})
export function rgb(value: Kinds["color"]) {
  const n = typeof value === "number" ? value : /^#[0-9a-f]{6}$/i.test(value) ? Number.parseInt(value.slice(1), 16) : -1
  if (!(n >= 0 && n <= 0xffffff)) throw new TypeError(`${JSON.stringify(value)} is no color. Write 0xffd166 or "#ffd166"`)
  return n
}
export function linear(value: Kinds["color"]) {
  const n = rgb(value)
  return [curve[n >> 16]!, curve[(n >> 8) & 255]!, curve[n & 255]!] as const
}

const one: Write<number> = (floats, _, at, value) => { floats[at] = value }
const whole: Write<number> = (_, words, at, value) => { words[at] = value }
const several = (count: number): Write<Vector> => (floats, _, at, value) => {
  if ("length" in value) {
    for (let i = 0; i < count; i++) floats[at + i] = value[i]!
    return
  }
  floats[at] = value.x
  floats[at + 1] = value.y
  if (count > 2) floats[at + 2] = value.z!
  if (count > 3) floats[at + 3] = value.w!
}
const wholes: Write<ArrayLike<number>> = (_, words, at, value) => words.set(value, at)
const light: Write<Kinds["color"]> = (floats, _, at, value) => {
  const n = rgb(value)
  floats[at] = curve[n >> 16]!
  floats[at + 1] = curve[(n >> 8) & 255]!
  floats[at + 2] = curve[n & 255]!
}

export interface KindInfo<T> {
  readonly wgsl: string
  readonly align: number
  readonly size: number
  /** How many numbers a mesh has for it at each corner, and how the card reads them there. */
  readonly numbers: number
  readonly vertex: GPUVertexFormat | undefined
  readonly write: Write<T>
}
const kind = <T>(
  wgsl: string, align: number, size: number, numbers: number, vertex: GPUVertexFormat | undefined, write: Write<T>
): KindInfo<T> => ({ wgsl, align, size, numbers, vertex, write })

export const kinds: { readonly [K in Kind]: KindInfo<Kinds[K]> } = {
  f32: kind("f32", 4, 4, 1, "float32", one),
  angle: kind("f32", 4, 4, 1, "float32", one),
  i32: kind("i32", 4, 4, 1, "sint32", whole),
  u32: kind("u32", 4, 4, 1, "uint32", whole),
  vec2f: kind("vec2f", 8, 8, 2, "float32x2", several(2)),
  vec3f: kind("vec3f", 16, 12, 3, "float32x3", several(3)),
  vec4f: kind("vec4f", 16, 16, 4, "float32x4", several(4)),
  quat: kind("vec4f", 16, 16, 4, "float32x4", several(4)),
  color: kind("vec3f", 16, 12, 1, "float32x3", light),
  vec2u: kind("vec2u", 8, 8, 2, "uint32x2", wholes),
  vec4u: kind("vec4u", 16, 16, 4, "uint32x4", wholes),
  mat4x4f: kind("mat4x4f", 16, 64, 16, undefined, several(16))
}

/** Whether its numbers have no fractions, so there is nothing between two of them. */
export const isWhole = (kind: Kind) => /u|i/.test(kinds[kind].wgsl)

/** A name for WGSL that is no word of the language and meets no other: what is left of `name`, and a number of its own. */
export const tidy = (name: string, own: number) => `${name.replace(/\W/g, "_").replace(/^[^a-z]+/i, "")}_${own}`

export interface Cell {
  readonly name: string
  /** What the struct calls it. */
  readonly member: string
  readonly kind: Kind
  /** Where it is and how long, counted in numbers. */
  readonly at: number
  readonly size: number
  readonly write: Write<never>
}
/** Where WGSL has each field of a struct. */
export interface Layout {
  readonly cells: readonly Cell[]
  /** Bytes from one to the next. */
  readonly stride: number
  readonly text: string
}

const up = (n: number, by: number) => Math.ceil(n / by) * by

export function layoutOf(fields: Group): Layout {
  let end = 0, most = 4
  const cells = Object.entries(fields).map(([name, kind], i): Cell => {
    const { align, size, write } = kinds[kind]
    const at = up(end, align)
    end = at + size
    most = Math.max(most, align)
    return { name, member: tidy(name, i), kind, at: at / 4, size: size / 4, write }
  })
  return {
    cells,
    stride: Math.max(up(end, most), 4),
    // WGSL has no empty structs.
    text: cells.map(({ member, kind }) => `${member}: ${kinds[kind].wgsl}`).join(", ") || "none_: u32"
  }
}

export const cellOf = (layout: Layout, name: string) => layout.cells.find(cell => cell.name === name)

/** The value of a name, which has to be there. */
export function present(values: Values, name: string) {
  const value = values[name]
  if (value === undefined) throw new TypeError(`${JSON.stringify(name)} is missing`)
  return value
}

export function pack(cells: readonly Cell[], floats: Float32Array, words: Uint32Array, values: Values, base = 0) {
  for (const { name, at, write } of cells) write(floats, words, base + at, present(values, name))
}
