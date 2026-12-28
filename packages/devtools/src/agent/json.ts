/**
 * The values of a game as JSON, small enough for an agent to read.
 *
 * Like the panel, it reads own data properties only: a getter of the game never runs, and a secret stays hidden.
 */
import * as Redacted from "effect/Redacted"
import type * as Schema from "effect/Schema"

export type Json = Schema.Json
export type Path = readonly (string | number)[]

/** How deep a value is read. A game holds nothing that a tool has to follow further. */
const deepest = 16
/** Items of a typed array that are written out. A longer one is a picture or a mesh. */
const longest = 256

/** Any value as JSON. What JSON has no word for is named instead, such as `"<redacted>"` or `"NaN"`. */
export function plain(value: unknown, above: readonly object[] = []): Json {
  switch (typeof value) {
    case "string": case "boolean": return value
    case "number": return Number.isFinite(value) ? value : String(value)
    case "bigint": return value + "n"
    case "undefined": return null
    case "symbol": return String(value)
    case "function": return "<function>"
    case "object": break
  }
  if (value === null) return null
  if (Redacted.isRedacted(value)) return "<redacted>"
  if (above.includes(value)) return "<circular>"
  if (above.length === deepest) return "<deeper>"
  const inner = (it: unknown) => plain(it, [...above, value])
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    const items = value instanceof ArrayBuffer || value instanceof DataView ? undefined : value as unknown as ArrayLike<unknown>
    return items && items.length <= longest ? Array.from(items, inner)
      : `<${value.constructor.name} of ${items ? items.length : value.byteLength + " bytes"}>`
  }
  if (Array.isArray(value)) return value.map(inner)
  if (value instanceof Map) return { "~map": [...value].map(inner) }
  if (value instanceof Set) return { "~set": [...value].map(inner) }
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "<invalid date>" : value.toISOString()
  if (value instanceof Error) return { name: value.name, message: value.message }
  const fields: Record<string, Json> = {}
  for (const [key, { enumerable, value: held, get }] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (enumerable && !get && held !== undefined) fields[key] = inner(held)
  }
  return fields
}

/** Without the fields that say nothing. */
export const compact = (fields: Readonly<Record<string, unknown>>): Record<string, Json> =>
  Object.fromEntries(Object.entries(fields).flatMap(([key, value]) => value === undefined ? [] : [[key, value as Json]]))

/** The characters of one answer. A longer one fills the memory of an agent with what it did not ask for. */
const budget = 24_000
const sizeOf = (value: Json) => JSON.stringify(value).length

/** What a value has right below it, without what is deeper. */
function outline(value: Json): Json {
  const brief = (child: Json): Json => {
    if (typeof child !== "object" || child === null) {
      return typeof child === "string" && child.length > 200 ? child.slice(0, 200) + "…" : child
    }
    return Array.isArray(child) ? `<array of ${child.length}>` : `<object: ${Object.keys(child).slice(0, 12).join(", ")}>`
  }
  if (typeof value !== "object" || value === null) return brief(value)
  if (!Array.isArray(value)) return Object.fromEntries(Object.entries(value).slice(0, 200).map(([key, child]) => [key, brief(child)]))
  return value.slice(0, 200).map(brief)
}

/** The value at a path, or the first key that is not there. */
export function at(value: Json, path: Path): { readonly value: Json } | { readonly missing: string } {
  let found = value
  for (const key of path) {
    // The length of an array is its own, but no part of the JSON.
    if (typeof found !== "object" || found === null || !Object.keys(found).includes(String(key))) return { missing: String(key) }
    found = (found as Record<string | number, Json>)[key]!
  }
  return { value: found }
}

/** The value, or its outline when it is too long for one answer. */
export const fit = (value: Json): Json => sizeOf(value) <= budget ? value : {
  "~outline": outline(value), note: "Too long for one answer. Give `path` to read a part of it."
}

/** As many of these rows as one answer has room for, from the end that matters. */
export function room<A extends Json>(rows: readonly A[], newest: boolean): readonly A[] {
  const kept: A[] = []
  let left = budget
  for (const row of newest ? rows.toReversed() : rows) {
    left -= sizeOf(row)
    if (left < 0 && kept.length) break
    kept.push(row)
  }
  return newest ? kept.reverse() : kept
}

export interface Change {
  readonly path: Path
  readonly from?: Json
  readonly to?: Json
}

/** Where two values differ. A side that has nothing there is left out. */
export function* changes(from: Json | undefined, to: Json | undefined, path: Path = []): Generator<Change> {
  if (Object.is(from, to)) return
  const open = (value: Json | undefined): value is { readonly [key: string]: Json } | readonly Json[] =>
    typeof value === "object" && value !== null
  if (!open(from) || !open(to) || Array.isArray(from) !== Array.isArray(to)) {
    yield { path, ...(from !== undefined && { from }), ...(to !== undefined && { to }) }
    return
  }
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    const read = (value: object) => Object.hasOwn(value, key) ? (value as Record<string, Json>)[key] : undefined
    yield* changes(read(from), read(to), [...path, Array.isArray(from) ? Number(key) : key])
  }
}
