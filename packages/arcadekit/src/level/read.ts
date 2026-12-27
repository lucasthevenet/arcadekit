import * as Data from "effect/Data"
import * as Schema from "effect/Schema"
import { canName, unnameable } from "../internal/node/name.js"
import * as Mat4 from "../math/Mat4.js"
import * as Vec2 from "../math/Vec2.js"

export const format = Schema.Literals(["tiled", "ldtk", "gltf"])
export type Format = typeof format.Type
export class InvalidLevel extends Data.TaggedError("InvalidLevel")<{
  readonly format: Format
  readonly path: string
  readonly reason: string
}> {
  override get message() { return `Invalid ${this.format} level at ${this.path}: ${this.reason}` }
}

export const text = Schema.String.check(Schema.makeFilter(s => s.trim().length > 0))
const positive = Schema.Int.check(Schema.isGreaterThan(0))
const cell = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff }))
export const grid = Schema.Struct({
  layer: text, origin: Vec2.schema, cellWidth: positive, cellHeight: positive,
  width: positive, height: positive, data: Schema.Array(cell)
}).check(Schema.makeFilter(g => g.width * g.height === g.data.length))
export type Grid = typeof grid.Type
const spawnId = Schema.String.check(Schema.makeFilter(id => canName(id) || `${JSON.stringify(id)} cannot be the id of an object. ${unnameable}`))
export const placement = {
  id: spawnId, name: Schema.String, layer: Schema.String,
  transform: Mat4.schema.check(Schema.makeFilter(Mat4.isAffine)),
  size: Vec2.schema.check(Schema.makeFilter(v => v.x >= 0 && v.y >= 0)), pivot: Vec2.schema
}
export type Placement = Schema.Struct.Type<typeof placement>
export interface Raw extends Placement {
  readonly _tag: string
  readonly props: unknown
}
export interface Output {
  readonly spawns: Raw[]
  readonly grids: Grid[]
}

export type ObjectData = Record<string, unknown>
export function record(value: unknown, path: string): ObjectData {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${path} must be an object`)
  return value as ObjectData
}

export function array(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new TypeError(`${path} must be an array`)
  return value
}

export function string(value: unknown, path: string, empty = false) {
  if (typeof value !== "string" || (!empty && !value.trim())) throw new TypeError(`${path} must be a string`)
  return value
}

/** The id of an object, which names its node. */
export function identity(value: unknown, path: string) {
  const id = string(value, path)
  if (!canName(id)) throw new TypeError(`${path} is ${JSON.stringify(id)}. ${unnameable}`)
  return id
}

export function number(value: unknown, path: string) {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new TypeError(`${path} must be a finite number`)
  return value
}

export function integer(value: unknown, path: string, min = Number.MIN_SAFE_INTEGER) {
  const n = number(value, path)
  if (!Number.isSafeInteger(n) || n < min) throw new RangeError(`Invalid integer at ${path}`)
  return n
}

export function vector(value: unknown, path: string) {
  const list = array(value, path)
  if (list.length !== 2) throw new RangeError(`Expected two coordinates at ${path}`)
  return Vec2.make(number(list[0], path), number(list[1], path))
}

export function fields(items: unknown, key: string, field: string) {
  const pairs = new Map<string, unknown>()
  for (const entry of array(items, "properties")) {
    const raw = record(entry, "property")
    const name = string(raw[key], key)
    if (pairs.has(name)) throw new TypeError(`Duplicate property ${name}`)
    if (!Object.hasOwn(raw, field)) throw new TypeError(`Missing value for ${name}`)
    pairs.set(name, raw[field])
  }
  return Object.fromEntries(pairs)
}

export function cells(value: unknown, w: number, h: number) {
  const data = array(value, "tile data")
  if (data.length !== w * h) throw new RangeError(`Expected ${w * h} cells, got ${data.length}`)
  return data.map((v, i) => {
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 0xffff_ffff) throw new RangeError(`Invalid cell ${i}`)
    return v
  })
}

/** Attach source locations while descending editor-specific data. */
export function at<A>(format: Format, path: string, read: () => A) {
  try {
    return read()
  } catch (cause) {
    if (cause instanceof InvalidLevel) throw cause
    throw new InvalidLevel({ format, path, reason: cause instanceof Error ? cause.message : String(cause) })
  }
}
