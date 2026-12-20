import * as Schema from "effect/Schema"
import { declaration } from "./internal/protocol.js"
import { Status as StatusSchema } from "./internal/roster.js"
import type * as Effect from "effect/Effect"
import type * as Message from "./Message.js"
import type * as Scene from "./Scene.js"
import type { Closed, InputFull } from "./internal/errors.js"

/** A stable slot in the simulation. Its occupant can change during a match. */
export interface Ref {
  readonly slot: number
}

/** A player allowed to act on this tick. Fixed and local sessions use the decimal slot number. */
export interface Active extends Ref {
  readonly member: string
  readonly present: true
}

/** A disconnected member stays assigned. Only a vacant slot has a null member. */
export type Status = Active | (Ref & { readonly member: string | null; readonly present: false })

const Change = Schema.Struct({ slot: Schema.Int, previous: StatusSchema, current: StatusSchema })

/**
 * One ordered batch of changed slots, delivered before gameplay on the first tick with a new roster.
 *
 * @category Messages
 * @since 1.0.0-alpha.3
 */
export class RosterChanged extends declaration("Message", "RosterChanged", {
  changes: Schema.NonEmptyArray(Change)
}) {
  static readonly source = "engine" as const
}

/** The roster and controls for one simulation tick. */
export type Read<D extends Scene.Spec> = Status & { readonly input: Scene.Controls<D> }

/** The authenticated player who submitted a message. */
export type Sender<D extends Scene.Spec> = Active & { readonly input: Scene.Controls<D> }

/** The only messages a player may submit, inferred from the scene registry. */
export type Intent<D extends Scene.Spec> = Extract<Scene.Messages<D>, { readonly source: "player" }>["Type"]

export type Receipt<D extends Scene.Spec, A extends Intent<D>> =
  Scene.Receipt<Extract<Scene.Messages<D>, { readonly tag: A["_tag"] }>>

export interface Player<D extends Scene.Spec, SubmitError = never, WaitError = never> extends Ref {
  readonly send: <A extends Intent<D>>(message: A) =>
    Effect.Effect<Message.Ticket<Receipt<D, A>, WaitError>, Closed | InputFull | SubmitError>
}
