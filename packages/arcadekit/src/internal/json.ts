/**
 * Values of a game as JSON, for what leaves this machine or outlives it: a checkpoint with its state and worlds, the
 * props of a session, and what its authority sends.
 *
 * What JSON holds is written and read as its schema says, and nothing else touches it. Only a value that
 * JSON does not hold, such as a bigint or Infinity, goes through `Schema.toCodecJson`. Using that for everything would
 * change values that need no help: it can read a null as undefined, and the text "3" as a bigint.
 *
 * The reader tries the plain form first, so it can take a bigint for text where the schema takes both. Such a value is
 * refused when it is written, before another machine goes on with the wrong one. An undefined that the schema requires
 * is written as null, and it stays null where the schema takes both.
 */
import * as Schema from "effect/Schema"
import { geometryOf } from "./geometry.js"

type Codec = Schema.ConstraintCodec<unknown, unknown>

type Excess = "error" | "ignore"

const isJson = Schema.is(Schema.Json)

/** Lets `JSON.stringify` tell apart what JSON does not hold. It fails on a bigint and writes Infinity as null. */
const apart = (_: string, value: unknown) =>
  typeof value === "bigint" || typeof value === "number" && !Number.isFinite(value) ? `${typeof value} ${value}` : value

/** A value as text to compare with another, never to read back. */
export const textOf = (value: unknown): string => JSON.stringify(value, apart)

/** A value with another one for every undefined in it. A field that gets undefined is left out. */
function filled(value: unknown, filler: null | undefined): unknown {
  if (value === undefined) return filler
  if (Array.isArray(value)) return value.map(held => filled(held, filler))
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype || geometryOf(value)) return value
  return Object.fromEntries(Object.entries(value).flatMap(([name, held]) => {
    const kept = filled(held, filler)
    return kept === undefined ? [] : [[name, kept]]
  }))
}

const codecFor = (schema: Codec, onExcessProperty: Excess) => {
  const options = { onExcessProperty }
  const encode = Schema.encodeUnknownSync(schema, options)
  const decode = Schema.decodeUnknownSync(schema, options)
  const fits = Schema.is(Schema.toEncoded(schema))
  const toJson = Schema.encodeUnknownSync(Schema.toCodecJson(Schema.toEncoded(schema)), options)
  const fromJson = Schema.decodeUnknownSync(Schema.toCodecJson(schema), options)
  const read = (json: unknown): unknown => {
    try {
      return decode(json)
    } catch {
      return fromJson(json)
    }
  }
  return {
    encode(value: unknown): Schema.Json {
      const encoded = encode(value)
      if (isJson(encoded)) return encoded
      const without = filled(encoded, undefined)
      const written = fits(without) ? without : encoded
      if (isJson(written)) return written
      const json = toJson(written)
      if (textOf(filled(encode(read(json)), null)) !== textOf(filled(written, null))) {
        throw new TypeError("A bigint, Infinity or NaN has the same form in JSON as a text that the schema also takes")
      }
      return json
    },
    decode: read
  }
}

const codecs = {
  error: new WeakMap<Codec, ReturnType<typeof codecFor>>(),
  ignore: new WeakMap<Codec, ReturnType<typeof codecFor>>()
}

/**
 * The JSON codec of a schema, made once. A field that the schema does not name is an error, unless it is to be ignored:
 * a message class can have fields of its own, and those stay behind.
 */
export function jsonOf(schema: Codec, excess: Excess = "error") {
  let codec = codecs[excess].get(schema)
  if (codec === undefined) {
    codec = codecFor(schema, excess)
    codecs[excess].set(schema, codec)
  }
  return codec
}
