import { declaration, type Declaration, type Fields, type Named } from "./internal/protocol.js"

export type Any = Named<"Event">

/**
 * Define a gameplay fact. Register it on the scene or player that emits it.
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
