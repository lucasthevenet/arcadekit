import * as Schema from "effect/Schema"
import type { Any } from "./contract.js"

export const strict = { onExcessProperty: "error" } as const

export function codec(schema: Schema.ConstraintCodec<any, unknown>) {
  const wire = Schema.toCodecJson(schema)
  return { encode: Schema.encodeUnknownSync(wire, strict) as (value: unknown) => Schema.Json, decode: Schema.decodeUnknownSync(wire, strict) }
}
export type Codec = ReturnType<typeof codec>
/** The schemas of a contract as JSON, for both ends. */
export const codecs = ({ shared, entity, owner }: Any) =>
  ({ shared: codec(shared), entity: codec(entity ?? Schema.Never), owner: owner && codec(owner) })
