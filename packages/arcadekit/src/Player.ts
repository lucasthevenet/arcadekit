import type * as Effect from "effect/Effect"
import type * as Action from "./Action.js"
import type * as Scene from "./Scene.js"
import type { Closed, InputFull } from "./internal/errors.js"

/** The stable simulation identity. Connection credentials stay in the host. */
export interface Seat {
  readonly slot: number
}

/** The only actions a player may submit, inferred from the scene registry. */
export type Intent<D extends Scene.Spec> = Extract<Scene.Actions<D>, { readonly source: "player" }>["Type"]

export type Receipt<D extends Scene.Spec, A extends Intent<D>> =
  Scene.Receipt<Extract<Scene.Actions<D>, { readonly tag: A["_tag"] }>>

export interface Player<D extends Scene.Spec, SubmitError = never, WaitError = never> extends Seat {
  readonly send: <A extends Intent<D>>(action: A) =>
    Effect.Effect<Action.Ticket<Receipt<D, A>, WaitError>, Closed | InputFull | SubmitError>
}
