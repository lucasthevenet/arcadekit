import type * as Effect from "effect/Effect"
import type { Closed } from "./internal/errors.js"
import { declaration, type Fields, type Named } from "./internal/protocol.js"

export interface Any extends Named<"Message"> {
  readonly source?: "player" | "engine" | "authority"
}

/**
 * Describe an intent. The resulting class validates the message payload.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { Message } from "arcadekit"
 *
 * class Collect extends Message.make("Collect", {
 *   input: { slot: Schema.Int }
 * }) {}
 *
 * export const message = new Collect({ slot: 2 })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function make<
  const T extends string,
  const F extends Fields = {}
>(tag: T, spec: { readonly input?: F } = {}) {
  for (const key of Object.keys(spec)) {
    if (key !== "input") throw new TypeError("Unknown message option " + key)
  }
  return declaration("Message", tag, spec.input ?? {} as F)
}

/** Declare a request that a player may submit. The runtime supplies the authenticated sender to the update handler. */
export function player<
  const T extends string,
  const F extends Fields = {}
>(tag: T, spec: { readonly input?: F } = {}) {
  return Object.assign(make<T, F>(tag, spec), { source: "player" as const })
}

/**
 * Declare a request only the session authority may submit, such as the result of a policy. It travels in the
 * authority's frame beside the player messages, so it is recorded and replayed and a replay never runs the policy.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function authority<
  const T extends string,
  const F extends Fields = {}
>(tag: T, spec: { readonly input?: F } = {}) {
  return Object.assign(make<T, F>(tag, spec), { source: "authority" as const })
}

/** Await confirmed processing. Observe gameplay outcomes on the confirmed event stream. */
export interface Ticket<A, E = never> {
  readonly awaitConfirmed: Effect.Effect<A, Closed | E>
}
