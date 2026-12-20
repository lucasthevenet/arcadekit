import type * as Effect from "effect/Effect"
import type * as Message from "./Message.js"
import type * as Scene from "./Scene.js"
import type { Closed, InputFull } from "./internal/errors.js"

/** A stable slot in the simulation. Its occupant can change during a match. */
export interface Seat {
  readonly slot: number
}

/** A player allowed to act on this tick. Fixed and local sessions use the decimal slot number. */
export interface Active extends Seat {
  readonly member: string
  readonly present: true
}

/** A disconnected member stays assigned. Only a vacant slot has a null member. */
export type Status = Active | (Seat & { readonly member: string | null; readonly present: false })

/** The only messages a player may submit, inferred from the scene registry. */
export type Intent<D extends Scene.Spec> = Extract<Scene.Messages<D>, { readonly source: "player" }>["Type"]

export type Receipt<D extends Scene.Spec, A extends Intent<D>> =
  Scene.Receipt<Extract<Scene.Messages<D>, { readonly tag: A["_tag"] }>>

export interface Player<D extends Scene.Spec, SubmitError = never, WaitError = never> extends Seat {
  readonly send: <A extends Intent<D>>(message: A) =>
    Effect.Effect<Message.Ticket<Receipt<D, A>, WaitError>, Closed | InputFull | SubmitError>
}
