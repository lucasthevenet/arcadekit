import type { Group, Kind, Kinds } from "./types.js"

/** Anything the view may hand over for a number of some kind. */
export type Datum = Kinds[Kind]
/** Vec2, Vec3 and Quat of `arcadekit/math` all read as this. */
interface Vector {
  readonly x: number
  readonly y: number
  readonly z?: number
  readonly w?: number
}

const up = (n: number, by: number) => Math.ceil(n / by) * by
const channel = (c: number) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
/** sRGB to linear light, for every byte a color can have. */
const curve = Float32Array.from({ length: 256 }, (_, i) => channel(i / 255))
const rgb = (value: number | `#${string}`) => typeof value === "string" ? Number.parseInt(value.slice(1), 16) : value

/** The numbers of a vector, however the view spells it. */
function coords(value: Datum): ArrayLike<number> {
  if (typeof value === "number") return [value]
  if (typeof value === "string") return [0]
  if (Array.isArray(value) || value instanceof Float32Array) return value
  const vector: Vector = value
  return [vector.x, vector.y, vector.z ?? 0, vector.w ?? 0]
}

type Write = (floats: Float32Array, words: Uint32Array, at: number, value: Datum) => void
const floats = (count: number): Write => (f, _w, at, value) => {
  const from = coords(value)
  for (let i = 0; i < count; i++) f[at + i] = from[i] ?? 0
}
const words = (count: number): Write => (_f, w, at, value) => {
  const from = coords(value)
  for (let i = 0; i < count; i++) w[at + i] = from[i] ?? 0
}
const color: Write = (f, _w, at, value) => {
  if (typeof value !== "number" && typeof value !== "string") return floats(3)(f, _w, at, value)
  const n = rgb(value)
  f[at] = curve[(n >>> 16) & 255]!
  f[at + 1] = curve[(n >>> 8) & 255]!
  f[at + 2] = curve[n & 255]!
}

export interface KindInfo {
  /** What it is called in WGSL. */
  readonly wgsl: string
  readonly align: number
  readonly size: number
  readonly write: Write
}

/** Every kind, with the alignment and size that WGSL gives it. */
export const kinds: { readonly [K in Kind]: KindInfo } = {
  f32: { wgsl: "f32", align: 4, size: 4, write: floats(1) },
  i32: { wgsl: "i32", align: 4, size: 4, write: (_f, w, at, v) => { w[at] = (coords(v)[0] ?? 0) | 0 } },
  u32: { wgsl: "u32", align: 4, size: 4, write: words(1) },
  angle: { wgsl: "f32", align: 4, size: 4, write: floats(1) },
  vec2f: { wgsl: "vec2f", align: 8, size: 8, write: floats(2) },
  vec3f: { wgsl: "vec3f", align: 16, size: 12, write: floats(3) },
  vec4f: { wgsl: "vec4f", align: 16, size: 16, write: floats(4) },
  vec2u: { wgsl: "vec2u", align: 8, size: 8, write: words(2) },
  vec4u: { wgsl: "vec4u", align: 16, size: 16, write: words(4) },
  mat4x4f: { wgsl: "mat4x4f", align: 16, size: 64, write: floats(16) },
  color: { wgsl: "vec3f", align: 16, size: 12, write: color },
  quat: { wgsl: "vec4f", align: 16, size: 16, write: floats(4) }
}

/** Linear light for a color as the view spells it, for the processor's own sums. */
export function linear(value: number | `#${string}`): readonly [number, number, number] {
  const n = rgb(value)
  return [curve[(n >>> 16) & 255]!, curve[(n >>> 8) & 255]!, curve[n & 255]!]
}

export interface Cell {
  readonly name: string
  /** Where it sits, counted in numbers. */
  readonly at: number
  readonly write: Write
}

/** Where every field of a group sits, and how wide one is altogether. */
export interface Layout {
  readonly fields: Group
  /** Byte offset of each field. */
  readonly where: { readonly [name: string]: number }
  readonly stride: number
  /** The members of the WGSL struct. */
  readonly text: string
  readonly cells: readonly Cell[]
}

/** A struct with no members is no struct, so an empty group keeps one number nobody reads. */
export const empty = "none_: u32"

export function layoutOf(fields: Group): Layout {
  const where: Record<string, number> = {}
  let at = 0
  let most = 4
  for (const [name, kind] of Object.entries(fields)) {
    const { align, size } = kinds[kind]
    at = up(at, align)
    where[name] = at
    at += size
    most = Math.max(most, align)
  }
  const members = Object.entries(fields).map(([name, kind]) => `${name}: ${kinds[kind].wgsl}`)
  return {
    fields,
    where,
    stride: Math.max(up(at, most), 4),
    text: members.join(", ") || empty,
    cells: Object.entries(fields).map(([name, kind]) => ({ name, at: where[name]! >> 2, write: kinds[kind].write }))
  }
}

/** Write the named numbers of one row at `base` bytes into a buffer. */
export function pack(
  cells: readonly Cell[], floats: Float32Array, words: Uint32Array, base: number,
  row: { readonly [name: string]: Datum }
) {
  const at = base >> 2
  for (const cell of cells) cell.write(floats, words, at + cell.at, row[cell.name]!)
}
