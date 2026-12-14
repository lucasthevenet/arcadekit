import { declaration, type Declaration, type Fields, type Named } from "./internal/protocol.js"

export type Any = Named<"Rejection">

/** An expected refusal, returned as data by a decision handler. */
export function make<const T extends string, const F extends Fields = {}>(
  tag: T,
  fields: F = {} as F
): Declaration<"Rejection", T, F> {
  return declaration("Rejection", tag, fields)
}
