import { declaration, type Declaration, type Fields, type Named } from "./internal/protocol.js"

export type Any = Named<"Event">

/**
 * Define a fact emitted by an accepted message or by the simulation. Declare it
 * in the message or scene so routes and policies can subscribe to it.
 *
 * @example
 * ```ts
 * import { Event } from "arcadekit"
 * import { Schema } from "effect"
 *
 * class Scored extends Event.make("Scored", { points: Schema.Int }) {}
 * export const goal = new Scored({ points: 3 })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function make<const T extends string, const F extends Fields = {}>(
  tag: T,
  fields: F = {} as F
): Declaration<"Event", T, F> {
  return declaration("Event", tag, fields)
}
