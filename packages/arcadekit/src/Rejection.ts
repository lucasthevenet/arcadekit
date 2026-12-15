import { declaration, type Declaration, type Fields, type Named } from "./internal/protocol.js"

export type Any = Named<"Rejection">

/**
 * Define an expected refusal that a decision handler can return to the
 * sender. Include any details needed to explain the refusal in the UI.
 *
 * @example
 * ```ts
 * import { Rejection } from "arcadekit"
 * import { Schema } from "effect"
 *
 * class Cooldown extends Rejection.make("Cooldown", { ticksLeft: Schema.Int }) {}
 * export const reason = new Cooldown({ ticksLeft: 5 })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function make<const T extends string, const F extends Fields = {}>(
  tag: T,
  fields: F = {} as F
): Declaration<"Rejection", T, F> {
  return declaration("Rejection", tag, fields)
}
