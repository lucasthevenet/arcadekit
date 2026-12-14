import { declaration, type Declaration, type Fields, type Named } from "./internal/protocol.js"

export type Any = Named<"Event">

/** A fact emitted by an accepted action or by the simulation. */
export function make<const T extends string, const F extends Fields = {}>(
  tag: T,
  fields: F = {} as F
): Declaration<"Event", T, F> {
  return declaration("Event", tag, fields)
}
