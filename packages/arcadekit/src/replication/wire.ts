import * as Schema from "effect/Schema"
import { capacity } from "../internal/runtime.js"
import { Failure, type Contract, type Limits } from "./model.js"

export const strict = { onExcessProperty: "error" } as const
const tick = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))
const key = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256))
const rows = Schema.Array(Schema.Tuple([key, Schema.Json]))
const header = { stream: key, tick }
const full = Schema.TaggedStruct("Full", {
  ...header, protocol: Schema.Literal(2), name: key, version: tick,
  /** The signature of the build, which is empty when the host names none. */
  game: Schema.String.check(Schema.isMaxLength(256)),
  match: key, player: Schema.NullOr(key), slot: Schema.optionalKey(tick), shared: Schema.Json, owner: Schema.optionalKey(Schema.Json), put: rows,
  accepted: Schema.optionalKey(tick), generation: Schema.optionalKey(tick)
})
const delta = Schema.TaggedStruct("Delta", {
  ...header, base: tick, shared: Schema.optionalKey(Schema.Json), owner: Schema.optionalKey(Schema.Json),
  put: rows, remove: Schema.Array(key)
})
export const readFrame = Schema.decodeUnknownSync(Schema.Union([full, delta]), strict)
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
    maxEntities: capacity(options.maxEntities ?? 10_000),
    maxPacketBytes: capacity(options.maxPacketBytes ?? 1_048_576)
  }
}

function codec<A>(schema: Schema.ConstraintCodec<A, unknown>) {
  const wire = Schema.toCodecJson(schema)
  return { encode: Schema.encodeUnknownSync(wire, strict), decode: Schema.decodeUnknownSync(wire, strict) }
}

export function codecs<S, V, O>(contract: Contract<S, V, O>) {
  return { shared: codec(contract.shared), entity: codec<V>(contract.entity ?? Schema.Never),
    owner: contract.owner && codec(contract.owner) }
}

export function attempt<A>(reason: Failure["reason"], f: () => A): A {
  try { return f() }
  catch (cause) { throw cause instanceof Failure ? cause : new Failure({ reason, cause }) }
}

export function retain<A>(history: Map<number, A>, tick: number, value: A, limit: number) {
  history.set(tick, value)
  if (history.size > limit) history.delete(history.keys().next().value!)
}
