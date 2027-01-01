/**
 * Large numbers that never change: the triangles of a mesh, and a tile of a land that a match has changed. A game holds them
 * by name.
 *
 * What has geometry says its name in a field, or a list of names, and text has no more of it than that. The numbers hang
 * beside the field behind a symbol. `JSON.stringify`, `freeze` and `Object.keys` do not see it, and `{ ...mesh }` keeps it.
 * The name is the hash of the numbers, so it stands for the same ones on every machine.
 *
 * So text that is read needs the numbers from somewhere else: from a table that came with it, or from the `make` of a node
 * that made the same geometry again.
 */
import * as Equal from "effect/Equal"
import * as Base64 from "effect/encoding/Base64"
import * as Hash from "effect/Hash"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { InvalidLand, packed, unpacked } from "../land/bytes.js"
import { Tile } from "../land/tile.js"
import { faultOf } from "../physics/internal/mesh.js"
import { isSealed } from "./data.js"
import { InvalidCheckpoint, NodeFailed } from "./errors.js"
import { nameOf, textOf } from "./secret.js"

export const key = "~arcadekit/Geometry"
const slot = Symbol.for(key)

type Words = Uint32Array<ArrayBuffer>
/** The numbers of a mesh, or a tile of a land. */
type Content = Words | Tile

/** The name of a tile begins with this, and that of a mesh never does. So a name says how to read the bytes. */
const tiled = "t:"
export const isTile = (name: string) => name.startsWith(tiled)
const nameFor = (content: Content) => content instanceof Tile ? tiled + textOf(content.digest) : nameOf(content)

/** Most games have no mesh, and then nobody has to look for one. */
let meshes = false
export const anyMesh = () => meshes

/** What hangs on a value. Without content, somebody read its name and the numbers are not found yet. */
export class Geometry implements Equal.Equal {
  // Private, because whatever walks through a value refuses a typed array that it can reach.
  #content: Content | undefined
  #bytes: Uint8Array | undefined
  constructor(readonly name: string, content?: Content) {
    this.#content = content
    if (!isTile(name)) meshes = true
  }
  get found() { return this.#content !== undefined }
  /** The numbers, if it is a mesh that is found. */
  get words() { return this.#content instanceof Tile ? undefined : this.#content }
  /** The heights, if it is a tile that is found. */
  get tile() { return this.#content instanceof Tile ? this.#content : undefined }
  /** Take what another one with this name has, unless it is found. */
  fill(other: Geometry) { this.#content ??= other.#content }
  /** The same for text and packets. Only what is found has them. */
  get bytes() {
    const content = this.#content!
    return this.#bytes ??= content instanceof Tile ? packed(content) : new Uint8Array(content.buffer)
  }
  // Two bodies are compared often, and the name says all of it.
  [Equal.symbol](that: unknown) { return that instanceof Geometry && that.name === this.name }
  [Hash.symbol]() { return Hash.string(this.name) }
}

type Names = string | readonly string[]
/** A value that names geometry: one, or a list. */
export interface Named<Name extends Names = string> {
  readonly [key]: Name
}
type Hung = Geometry | readonly Geometry[]
type Holding<Name extends Names = string> = Named<Name> & { readonly [slot]?: Hung }

/** The fields that give a value this geometry. */
export function naming(words: Words): Named {
  const made = new Geometry(nameFor(words), words), fields = { [key]: made.name, [slot]: made }
  return fields
}

/** A tile is worked out once, however often it is written. */
const tiles = new WeakMap<Tile, Geometry>()
export function geometryFor(tile: Tile): Geometry {
  const made = tiles.get(tile) ?? new Geometry(nameFor(tile), tile)
  tiles.set(tile, made)
  return made
}
/** The fields that give a value these tiles. */
export function namingTiles(all: readonly Tile[]): Named<readonly string[]> {
  const made = all.map(geometryFor), fields = { [key]: made.map(({ name }) => name), [slot]: made }
  return fields
}

/** Whether a value names geometry, as somebody says who may be wrong. */
export const isNamed = (value: object): value is Holding => key in value && typeof value[key] === "string"
/** The same for one that may name a list. */
const names = (value: object): value is Holding<Names> =>
  isNamed(value) || key in value && Array.isArray(value[key]) && value[key].every(name => typeof name === "string")

/** Each name in a value, with its geometry. One that somebody wrote by hand has none, and neither has one with the name of another. */
export function eachIn(value: Holding<Names>): readonly (readonly [name: string, geometry: Geometry | undefined])[] {
  const found = [value[slot] ?? []].flat()
  return [value[key]].flat().map((name, i) => [name, found[i]?.name === name ? found[i] : undefined])
}
/** The geometry of a value that names one. */
export const geometryOf = (value: object): Geometry | undefined => isNamed(value) ? eachIn(value)[0]![1] : undefined

/** The tiles of a value that names some. Throws for one that is not there, and for what is none. */
export const tilesIn = (value: Named<readonly string[]>, node: string): readonly Tile[] => eachIn(value).map(([name, geometry]) => {
  if (!geometry?.tile) throw lacking(name, node)
  return geometry.tile
})

/** Hang geometry on JSON that names it. */
const hang = <A extends Named<Names>>(named: A, geometry: Hung): A => Object.assign(named, { [slot]: geometry })
/** The same with what `find` gives, which may be without content. Throws for JSON that names none. */
export function equipped(json: object, find: (name: string) => Geometry): object {
  if (!names(json)) throw new TypeError("Expected a value that names geometry")
  return hang(json, typeof json[key] === "string" ? find(json[key]) : json[key].map(find))
}
/** The JSON of a land that a match has changed: the one it was made from, and the numbers and the names of its other tiles. */
export interface Tiles extends Named<readonly string[]> {
  readonly from: string
  readonly at: readonly number[]
}
export const listsTiles = (value: object): value is Tiles =>
  "from" in value && typeof value.from === "string" && "at" in value && Array.isArray(value.at) && names(value) && value.at.length === value[key].length
/** JSON that lists tiles, as far as those are here, and the numbers of the others. */
export function divided(json: Tiles): { readonly here: Tiles; readonly late: readonly number[] } {
  const all = eachIn(json).map(([name, geometry], i) => ({ name, geometry, at: json.at[i]! })), here = all.filter(({ geometry }) => geometry?.found)
  return {
    here: hang({ from: json.from, at: here.map(({ at }) => at), [key]: here.map(({ name }) => name) }, here.map(({ geometry }) => geometry!)),
    late: all.flatMap(({ geometry, at }) => geometry?.found ? [] : [at])
  }
}
/** Whether a value names geometry, and has all of it. */
export const isWhole = (value: object): boolean => names(value) && eachIn(value).every(([, geometry]) => geometry?.found)

/** All that names geometry in a value. */
export function* namedIn(value: unknown): Generator<Named<Names>> {
  // A set goes on with what is added to it, and has each object once.
  const all = new Set([value])
  for (const one of all) {
    if (typeof one !== "object" || one === null || isSealed(one)) continue
    if (names(one)) yield one
    else for (const held of Object.values(one)) if (typeof held === "object") all.add(held)
  }
}

/** The geometry that a value names, each once. */
export const geometryIn = (value: unknown): readonly Geometry[] =>
  [...new Map(Array.from(namedIn(value), eachIn).flat().flatMap(([name, one]) => one ? [[name, one] as const] : [])).values()]

/** Whether all geometry is here that a value names. */
export const isHere = (value: unknown): boolean => geometryIn(value).every(({ found }) => found)
/** JSON that is of no use before all of its geometry is here, so nobody sends it earlier. */
export function here<A>(json: A): A {
  const late = geometryIn(json).find(({ found }) => !found)
  if (late) throw new Lacking(`The geometry ${late.name} is missing. The room took it that this machine has it`)
  return json
}

/** A message goes out by itself, and whoever gets it may not have what it names. */
export function refuse(tag: string, message: unknown) {
  if (namedIn(message).next().done) return
  throw new TypeError(`${tag} holds a mesh, and a message brings none along. Send its name or a number instead, and look the mesh up`)
}

/** Whether JSON has the name in it under which a value names its geometry, as a key or in a text. */
export const mentions = (json: unknown): boolean => JSON.stringify(json)?.includes(key) === true

/** Geometry as text: the bytes in Base64, by name. */
export const Table = Schema.Record(Schema.String, Schema.String)
export type Table = typeof Table.Type

/** The field that brings geometry along. There is none when there is nothing to bring. */
export function table(all: Iterable<Geometry>): { readonly geometry?: Table } {
  const rows = new Map(Array.from(all, one => [one.name, one]))
  return rows.size === 0 ? {} : {
    geometry: Object.fromEntries([...rows.keys()].sort().map(name => [name, Base64.encode(rows.get(name)!.bytes)]))
  }
}

/** The numbers of a mesh. A copy, because they have to begin at a multiple of four. */
const wordsOf = (bytes: Uint8Array) => bytes.byteLength % 4 === 0 ? new Uint32Array(bytes.slice().buffer) : undefined
function tileOf(bytes: Uint8Array) {
  try {
    return unpacked(bytes)
  } catch (cause) {
    if (cause instanceof InvalidLand) return undefined
    throw cause
  }
}
/** Read the bytes of a geometry. A name stands for one mesh or one tile only, and only a right one can go to a solver. */
export function read(name: string, bytes: Uint8Array): Geometry {
  const content = isTile(name) ? tileOf(bytes) : wordsOf(bytes)
  if (!content || nameFor(content) !== name) throw new TypeError(`The geometry ${name} is damaged`)
  const fault = content instanceof Tile ? undefined : faultOf(content)
  if (fault !== undefined) throw new TypeError(fault)
  return new Geometry(name, content)
}

export const readTable = (table: Table = {}): readonly Geometry[] => Object.entries(table).map(([name, text]) => {
  const bytes = Result.getOrUndefined(Base64.decode(text))
  if (!bytes) throw new TypeError(`The geometry ${name} is damaged`)
  return read(name, bytes)
})

/** The geometry of all that is read together. What has the same name shares it. */
export class Shelf {
  private readonly all = new Map<string, Geometry>()
  /** Who named geometry first that was not there. */
  private readonly asked = new Map<string, string>()

  constructor(there: Iterable<Geometry> = []) { for (const one of there) this.give(one) }

  /** Put geometry there, also for what asked for it before. */
  give(geometry: Geometry) {
    const found = this.all.get(geometry.name)
    if (found) found.fill(geometry)
    else this.all.set(geometry.name, geometry)
  }

  /** Hang it on all that names some in JSON that was just read. What is not there yet can still come, and it gives the first. */
  hang(json: unknown, node: string): string | undefined {
    let missing: string | undefined
    const find = (name: string) => {
      const found = this.all.get(name) ?? new Geometry(name)
      this.all.set(name, found)
      if (!found.found) {
        missing ??= name
        if (!this.asked.has(name)) this.asked.set(name, node)
      }
      return found
    }
    for (const one of namedIn(json)) hang(one, typeof one[key] === "string" ? find(one[key]) : one[key].map(find))
    return missing
  }

  /** The same for JSON that is of no use before all of it is there. */
  equip(json: unknown, node: string) {
    const name = this.hang(json, node)
    if (name !== undefined) throw lacking(name, node)
  }

  /** What is not there yet: each name, and the node that asked for it first. */
  missing(): readonly (readonly [name: string, node: string])[] {
    return [...this.asked].filter(([name]) => !this.all.get(name)!.found)
  }
  /** Go on only with all of it. */
  whole() {
    const [first] = this.missing()
    if (first) throw lacking(...first)
  }
}

/** Something names geometry that this machine does not have. */
class Lacking extends TypeError {}
const lacking = (name: string, node: string) => new NodeFailed({
  node, cause: new Lacking(`The geometry ${name} is missing. It did not come along, and no \`make\` gives it`)
})
/** Which geometry is missing, when that is why something could not be read. */
export const lackingIn = (cause: unknown): Lacking | undefined => cause instanceof Lacking ? cause
  : cause instanceof NodeFailed || cause instanceof InvalidCheckpoint ? lackingIn(cause.cause) : undefined
