import * as Schema from "effect/Schema"
import { declaration } from "./internal/protocol.js"
import { Status as StatusSchema } from "./internal/roster.js"
import type * as Input from "./Input.js"
import type * as Event from "./Event.js"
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

export type Snapshot<D extends Scene.Spec> = Status & (D extends { players: { spec: infer P extends Spec } }
  ? { readonly model?: Model<P> } : {})

/** The roster and controls for one simulation tick. */
export type Read<D extends Scene.Spec> = Snapshot<D> & { readonly input: Scene.Controls<D> }

/** The authenticated player who submitted a message. */
export type Sender<D extends Scene.Spec> = Active & Read<D>

/** The only messages a player may submit, inferred from the scene registry. */
export type Intent<D extends Scene.Spec> = Extract<Scene.Messages<D>, { readonly source: "player" }>["Type"]

export type Receipt<D extends Scene.Spec, A extends Intent<D>> =
  Scene.Receipt<Extract<Scene.Messages<D>, { readonly tag: A["_tag"] }>>

export interface Player<D extends Scene.Spec, SubmitError = never, WaitError = never> extends Ref {
  readonly send: <A extends Intent<D>>(message: A) =>
    Effect.Effect<Message.Ticket<Receipt<D, A>, WaitError>, Closed | InputFull | SubmitError>
}

/** Rules for one member. The arena supplies the clock, world and external resources. */
export interface Spec {
  readonly name: string
  readonly version?: number
  readonly props?: Schema.ConstraintCodec<unknown, unknown>
  readonly input: Input.Layout
  readonly model: Schema.ConstraintCodec<unknown, unknown>
  readonly messages?: readonly (Message.Any & { readonly source?: "player" })[]
  readonly events?: readonly Event.Any[]
}

export type Props<P extends Spec> = P extends { props: Schema.Constraint } ? P["props"]["Type"] : Record<string, never>
export type Model<P extends Spec> = P["model"]["Type"]
export type Messages<P extends Spec> = P extends { messages: readonly Message.Any[] } ? P["messages"][number] : never
export type Events<P extends Spec> = P extends { events: readonly Event.Any[] } ? P["events"][number] : never
export type GameMessage<P extends Spec> = Exclude<Messages<P>, { readonly source: "player" }>["Type"]

export interface Result<P extends Spec> {
  readonly set: (model: Model<P>) => Result<P>
  readonly evolve: (patch: {
    readonly [K in keyof Model<P>]?: Model<P>[K] | ((previous: Model<P>[K]) => Model<P>[K])
  }) => Result<P>
  readonly emit: (...facts: readonly Events<P>["Type"][]) => Result<P>
}

export interface Initial<P extends Spec> {
  readonly self: Ref & { readonly member: string }
  readonly props: Props<P>
  readonly random: Scene.Random
  readonly after: (key: string, ticks: number, message: GameMessage<P>) => void
  readonly every: (key: string, ticks: number, message: GameMessage<P>) => void
  readonly cancel: (key: string) => boolean
}

export interface Context<P extends Spec> extends Initial<P>, Result<P> {
  readonly self: Active
  readonly model: Model<P>
  readonly input: Input.State<P["input"]>
  readonly tick: number
  readonly dt: number
}

type Updates<P extends Spec> = {
  readonly [A in Messages<P> as A["tag"]]: ($: Context<P>, message: A["Type"]) => Model<P> | Result<P>
}
export type Program<P extends Spec> = {
  readonly init: ($: Initial<P>) => Model<P>
  readonly step?: ($: Context<P>) => Model<P> | Result<P>
} & ([Messages<P>] extends [never] ? { readonly update?: never } : { readonly update: Updates<P> })

export interface Logic<P extends Spec> {
  readonly spec: P
  readonly program: Program<P>
}

export interface Definition<P extends Spec> {
  readonly spec: P
  readonly logic: (program: Program<P>) => Logic<P>
}

/**
 * Define one player's data and message ownership. Bind the resulting logic with Scene.player.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function define<const P extends Spec>(
  options: P & Record<Exclude<keyof P, keyof Spec>, never>
): Definition<P> {
  const { name, version = 1, messages = [], events = [] } = options
  if (!name.trim() || !Number.isSafeInteger(version) || version < 1 ||
      !options.input?.controls || !Schema.isSchema(options.model)) throw new TypeError("Invalid player definition")
  const allowed = ["name", "version", "props", "input", "model", "messages", "events"]
  for (const key of Object.keys(options)) if (!allowed.includes(key)) throw new TypeError("Invalid player field " + key)
  const tags = new Set(messages.map(m => m.tag))
  if (messages.length !== tags.size || messages.some(m => m.kind !== "Message" || (m.source && m.source !== "player"))) {
    throw new TypeError("Invalid or duplicate player message")
  }
  if (events.length !== new Set(events.map(e => e.tag)).size || events.some(e => e.kind !== "Event")) {
    throw new TypeError("Invalid or duplicate player event")
  }
  const spec = Object.freeze({
    ...options,
    ...(options.messages && { messages: Object.freeze([...messages]) }),
    ...(options.events && { events: Object.freeze([...events]) })
  })
  function logic(program: Program<P>): Logic<P> {
    const { init, update, step } = program
    if (typeof init !== "function" || (step !== undefined && typeof step !== "function") ||
        Object.keys(program).some(key => !["init", "update", "step"].includes(key))) {
      throw new TypeError("Invalid player logic")
    }
    const handlers = Object.entries(update ?? {})
    if (handlers.length !== tags.size || handlers.some(([key, fn]) => !tags.has(key) || typeof fn !== "function")) {
      throw new TypeError("Player handlers must match the message declarations")
    }
    const copy: Program<P> = { ...program }
    if (update) Object.assign(copy, { update: Object.freeze({ ...update }) })
    return Object.freeze({ spec, program: Object.freeze(copy) as Program<P> })
  }
  return Object.freeze({ spec, logic })
}
