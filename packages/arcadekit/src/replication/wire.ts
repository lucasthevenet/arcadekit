import * as Schema from "effect/Schema"
import { capacity } from "../internal/runtime.js"
import { Failure, type Contract, type Limits } from "./model.js"

export const strict = { onExcessProperty: "error" } as const
/** Goes up when packets change, so that two ends of different releases part at once. */
export const protocol = 5
const tick = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))
const id = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }))
const key = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256))
const fields = Schema.Record(Schema.String, Schema.Json)
/** The id of a node, its contract, the node above it, whether it is the viewer's own, and its fields. */
const added = Schema.Array(Schema.Tuple([id, key, Schema.NullOr(id), Schema.Boolean, fields]))
const header = { stream: key, tick }
const full = Schema.TaggedStruct("Full", {
  ...header, protocol: Schema.Literal(protocol), name: key, version: tick, rate: Schema.Finite,
  match: key, player: Schema.NullOr(key), slot: Schema.optionalKey(tick), add: added
})
const delta = Schema.TaggedStruct("Delta", {
  ...header, base: tick, add: added, put: Schema.Array(Schema.Tuple([id, fields])), remove: Schema.Array(id)
})
export const readFrame = Schema.decodeUnknownSync(Schema.Union([full, delta]), strict)
export type Added = typeof added.Type[number]
export const readControl = Schema.decodeUnknownSync(Schema.Union([
  Schema.TaggedStruct("Ack", header), Schema.TaggedStruct("Resync", header)
]), strict)

/** Which stream a snapshot or an answer to one belongs to, from its first characters. Any other packet has none. */
export const streamOf = (packet: string): string | undefined =>
  /^\{"_tag":"(?:Full|Delta|Ack|Resync)","stream":"([^"\\]{1,256})"/.exec(packet.slice(0, 300))?.[1]

/** What a whole snapshot says of itself, or nothing for a change to one. */
export function headOf(packet: string) {
  if (!packet.startsWith('{"_tag":"Full"')) return undefined
  const frame = readFrame(JSON.parse(packet))
  return frame._tag === "Full" ? frame : undefined
}

const encoder = new TextEncoder()
export function bounded(text: string, limit: number) {
  if (typeof text !== "string" || text.length > limit || encoder.encode(text).length > limit) {
    throw new Failure({ reason: "limit" })
  }
  return text
}

export function limits(options: Limits) {
  return {
    history: capacity(options.history ?? 32),
    maxNodes: capacity(options.maxNodes ?? 10_000),
    maxPacketBytes: capacity(options.maxPacketBytes ?? 1_048_576)
  }
}

/** How each field of a contract is written. */
export interface Codec {
  readonly names: readonly string[]
  /** All fields, and none besides. */
  readonly encode: (data: Readonly<Record<string, unknown>>) => Readonly<Record<string, Schema.Json>>
  /** Those fields that are there. */
  readonly decode: (json: Readonly<Record<string, Schema.Json>>) => Readonly<Record<string, unknown>>
}

function codec({ key, data }: Contract): Codec {
  const fields = new Map(Object.entries(data).map(([name, schema]) => {
    const wire = Schema.toCodecJson(schema as Schema.ConstraintCodec<unknown, unknown>)
    return [name, { encode: Schema.encodeUnknownSync(wire, strict), decode: Schema.decodeUnknownSync(wire, strict) }] as const
  }))
  const names = [...fields.keys()]
  return {
    names,
    encode: data => Object.fromEntries(names.map(name => {
      if (!Object.hasOwn(data, name)) throw new TypeError(`${key} is shown without its field ${name}`)
      const json = fields.get(name)!.encode(data[name]) as Schema.Json | undefined
      if (json === undefined) throw new TypeError(`${name} of ${key} is undefined, which cannot be sent. Use null or an Option`)
      return [name, json]
    })),
    decode: json => Object.fromEntries(Object.entries(json).map(([name, value]) => {
      const field = fields.get(name)
      if (!field) throw new Failure({ reason: "malformed" })
      return [name, field.decode(value)]
    }))
  }
}

/** How the nodes of each contract are written, by its name. */
export const codecs = (nodes: readonly Contract[]): ReadonlyMap<string, Codec> => new Map(nodes.map(node => [node.key, codec(node)]))

export function attempt<A>(reason: Failure["reason"], f: () => A): A {
  try { return f() }
  catch (cause) { throw cause instanceof Failure ? cause : new Failure({ reason, cause }) }
}

export function retain<A>(history: Map<number, A>, tick: number, value: A, limit: number) {
  history.set(tick, value)
  if (history.size > limit) history.delete(history.keys().next().value!)
}
