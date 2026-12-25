/**
 * Values of a scene as JSON, for what leaves this machine or outlives it: a checkpoint, and the props of a session.
 *
 * What JSON holds is written and read as the schema of the scene says, and nothing else touches it. Only a value that
 * JSON does not hold, such as a bigint or Infinity, goes through `Schema.toCodecJson`. Using that for everything would
 * change values that need no help: it can read a null as undefined, and the text "3" as a bigint.
 */
import * as Schema from "effect/Schema"

type Codec = Schema.ConstraintCodec<unknown, unknown>

const strict = { onExcessProperty: "error" } as const
const isJson = Schema.is(Schema.Json)

/**
 * A value without its undefined fields, which is what `JSON.stringify` makes of it. `Schema.toCodecJson` writes them as
 * null, and a schema that takes both would read them back as null.
 */
function defined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(defined)
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return value
  return Object.fromEntries(
    Object.entries(value).flatMap(([name, held]) => held === undefined ? [] : [[name, defined(held)]]))
}

const codecFor = (schema: Codec) => {
  const encode = Schema.encodeUnknownSync(schema, strict)
  const decode = Schema.decodeUnknownSync(schema, strict)
  const toJson = Schema.encodeUnknownSync(Schema.toCodecJson(Schema.toEncoded(schema)), strict)
  const fromJson = Schema.decodeUnknownSync(Schema.toCodecJson(schema), strict)
  return {
    encode(value: unknown): Schema.Json {
      const encoded = encode(value)
      if (isJson(encoded)) return encoded
      const written = defined(encoded)
      return isJson(written) ? written : toJson(written)
    },
    decode(json: unknown): unknown {
      try {
        return decode(json)
      } catch {
        return fromJson(json)
      }
    }
  }
}

const codecs = new WeakMap<Codec, ReturnType<typeof codecFor>>()

/** The JSON codec of a schema, made once. */
export function jsonOf(schema: Codec) {
  let codec = codecs.get(schema)
  if (codec === undefined) {
    codec = codecFor(schema)
    codecs.set(schema, codec)
  }
  return codec
}
