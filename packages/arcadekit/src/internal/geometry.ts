/**
 * Large numbers that never change, such as the triangles of a mesh. A game holds them by name.
 *
 * What has geometry says its name in a field, and text has no more of it than that. The numbers hang beside the field behind
 * a symbol. `JSON.stringify`, `freeze` and `Object.keys` do not see it, and `{ ...mesh }` keeps it. The name is the hash of
 * the numbers, so it stands for the same ones on every machine.
 *
 * So text that is read needs the numbers from somewhere else: from a table that came with it, or from the `make` of a node
 * that made the same geometry again.
 */
import * as Equal from "effect/Equal"
import * as Base64 from "effect/encoding/Base64"
import * as Hash from "effect/Hash"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { faultOf } from "../physics/internal/mesh.js"
import { InvalidCheckpoint, NodeFailed } from "./errors.js"
import { nameOf } from "./secret.js"

export const key = "~arcadekit/Geometry"
const slot = Symbol.for(key)

type Words = Uint32Array<ArrayBuffer>

/** What hangs on a value. Without words, somebody read its name and the numbers are not found yet. */
export class Geometry implements Equal.Equal {
  // Private, because whatever walks through a value refuses a typed array that it can reach.
  #words: Words | undefined
  constructor(readonly name: string, words?: Words) { this.#words = words }
  get words() { return this.#words }
  /** Take the numbers of another one with this name, unless it has them. */
  fill({ words }: Geometry) { this.#words ??= words }
  /** The same numbers for text and packets. Only what is found has them. */
  get bytes() { return new Uint8Array(this.#words!.buffer) }
  // Two bodies are compared often, and the name says all of it.
  [Equal.symbol](that: unknown) { return that instanceof Geometry && that.name === this.name }
  [Hash.symbol]() { return Hash.string(this.name) }
}

/** A value that names geometry. */
export interface Named {
  readonly [key]: string
}

/** The fields that give a value this geometry. */
export function naming(words: Words): Named {
  const made = new Geometry(nameOf(words), words), fields = { [key]: made.name, [slot]: made }
  return fields
}

/** Whether a value names geometry, as somebody says who may be wrong. */
export const isNamed = (value: object): value is Named & { readonly [slot]?: Geometry } => key in value && typeof value[key] === "string"

/** The geometry of a value. One that somebody wrote by hand has none, and neither has one with the name of another. */
export function geometryOf(value: object): Geometry | undefined {
  if (!isNamed(value)) return undefined
  const found = value[slot]
  return found?.name === value[key] ? found : undefined
}

/** Hang geometry on JSON that names it. */
export const hang = (named: Named, geometry: Geometry) => Object.assign(named, { [slot]: geometry })

/** All that names geometry in a value. */
export function* namedIn(value: unknown): Generator<Named> {
  // A set goes on with what is added to it, and has each object once.
  const all = new Set([value])
  for (const one of all) {
    if (typeof one !== "object" || one === null) continue
    if (isNamed(one)) yield one
    else for (const held of Object.values(one)) if (typeof held === "object") all.add(held)
  }
}

/** The geometry that a value names, each once. */
export const geometryIn = (value: unknown): readonly Geometry[] =>
  [...new Map(Array.from(namedIn(value), one => geometryOf(one)).flatMap(one => one ? [[one.name, one] as const] : [])).values()]

/** A message goes out by itself, and whoever gets it may not have what it names. */
export function refuse(tag: string, message: unknown) {
  if (namedIn(message).next().done) return
  throw new TypeError(`${tag} holds a mesh, and a message brings none along. Send its name or a number instead, and look the mesh up`)
}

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

/** Read the bytes of a geometry. A name stands for one array only, and only a right one can go to a solver. */
export function read(name: string, bytes: Uint8Array): Geometry {
  // A copy, because the words have to begin at a multiple of four.
  const words = bytes.byteLength % 4 === 0 ? new Uint32Array(bytes.slice().buffer) : undefined
  if (!words || nameOf(words) !== name) throw new TypeError(`The geometry ${name} is damaged`)
  const fault = faultOf(words)
  if (fault !== undefined) throw new TypeError(fault)
  return new Geometry(name, words)
}

export const readTable = (table: Table = {}): readonly Geometry[] => Object.entries(table).map(([name, text]) => {
  const bytes = Result.getOrUndefined(Base64.decode(text))
  if (!bytes) throw new TypeError(`The geometry ${name} is damaged`)
  return read(name, bytes)
})

/** How many bytes of it both ends of a link remember. */
const most = 2 ** 26

/**
 * What went over one link by name, so that the name is enough the second time. A match can make geometry all the time, so
 * there is an end to it. Then both ends forget all of it, at the same place in their packets.
 */
export class Sent<A> {
  private readonly all = new Map<string, A>()
  private size = 0
  get(name: string) { return this.all.get(name) }
  add(name: string, size: number, what: A) {
    if (this.size + size > most) {
      this.all.clear()
      this.size = 0
    }
    this.all.set(name, what)
    this.size += size
  }
}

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
    for (const one of namedIn(json)) {
      const name = one[key], found = this.all.get(name) ?? new Geometry(name)
      this.all.set(name, found)
      hang(one, found)
      if (found.words) continue
      missing ??= name
      if (!this.asked.has(name)) this.asked.set(name, node)
    }
    return missing
  }

  /** The same for JSON that is of no use before all of it is there. */
  equip(json: unknown, node: string) {
    const name = this.hang(json, node)
    if (name !== undefined) throw lacking(name, node)
  }

  /** What is not there yet: each name, and the node that asked for it first. */
  missing(): readonly (readonly [name: string, node: string])[] {
    return [...this.asked].filter(([name]) => !this.all.get(name)!.words)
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
