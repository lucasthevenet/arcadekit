import type * as Effect from "effect/Effect"
import type { Closed } from "./internal/errors.js"
import type * as Event from "./Event.js"
import { declaration, type Fields, type Named } from "./internal/protocol.js"

export interface Any extends Named<"Action"> {
  readonly source?: "player"
  readonly events: readonly Event.Any[]
}

/**
 * Describe an intent and the only facts that its update may return. The resulting class validates the action payload.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { Action, Event } from "arcadekit"
 *
 * class Collected extends Event.make("Collected", { points: Schema.Int }) {}
 * class Collect extends Action.make("Collect", {
 *   input: { slot: Schema.Int },
 *   events: [Collected]
 * }) {}
 *
 * export const action = new Collect({ slot: 2 })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function make<
  const T extends string,
  const F extends Fields = {},
  const E extends readonly Event.Any[] = readonly []
>(tag: T, spec: { readonly input?: F; readonly events?: E } = {}) {
  return Object.assign(declaration("Action", tag, spec.input ?? {} as F), {
    events: Object.freeze([...(spec.events ?? [])]) as unknown as E
  })
}

/** Declare a request that a player may submit. The runtime supplies the authenticated sender to the update handler. */
export function player<
  const T extends string,
  const F extends Fields = {},
  const E extends readonly Event.Any[] = readonly []
>(tag: T, spec: { readonly input?: F; readonly events?: E } = {}) {
  return Object.assign(make<T, F, E>(tag, spec), { source: "player" as const })
}

/** Await confirmed processing. Observe gameplay outcomes on the confirmed event stream. */
export interface Ticket<A, E = never> {
  readonly awaitConfirmed: Effect.Effect<A, Closed | E>
}
