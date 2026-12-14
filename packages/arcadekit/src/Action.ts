import type * as Event from "./Event.js"
import type * as Rejection from "./Rejection.js"
import { declaration, type Fields, type Named } from "./internal/protocol.js"

export interface Any extends Named<"Action"> {
  readonly events: readonly Event.Any[]
  readonly rejects: readonly Rejection.Any[]
}

/** Describe an intent and the only outcomes that its decision may return. */
export function make<
  const T extends string,
  const F extends Fields = {},
  const E extends readonly Event.Any[] = readonly [],
  const R extends readonly Rejection.Any[] = readonly []
>(tag: T, spec: { readonly input?: F; readonly events?: E; readonly rejects?: R } = {}) {
  return Object.assign(declaration("Action", tag, spec.input ?? {} as F), {
    events: Object.freeze([...(spec.events ?? [])]) as unknown as E,
    rejects: Object.freeze([...(spec.rejects ?? [])]) as unknown as R
  })
}
