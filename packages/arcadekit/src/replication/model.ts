import * as Data from "effect/Data"
import type * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import type { Unknown } from "../Known.js"
import type { Action } from "../input/actions.js"
import type { FromPlayer } from "../Message.js"
import type * as Player from "../Player.js"
import type { Game, Shape } from "../internal/kernel/game.js"
import type { Projector, SessionProjection } from "./session.js"

export class Failure extends Data.TaggedError("ReplicationFailure")<{
  readonly reason: "protocol" | "malformed" | "projection" | "limit"
  readonly cause?: unknown
}> {}

export interface Contract<S, V = never, O = never, Id extends string = string> {
  /** Stable application protocol name. Bump version whenever the wire format changes. */
  readonly name: string
  readonly version: number
  readonly shared: Schema.ConstraintCodec<S, unknown>
  /** The axes, buttons and vectors of the match. A page that shows it needs them in its layer. */
  readonly input?: Readonly<Record<string, Action<Id>>>
  /** The messages a member may send. A peer does not have the game, so it sends the authority none but these. */
  readonly accepts?: readonly FromPlayer[]
  readonly entity?: Schema.ConstraintCodec<V, unknown>
  readonly owner?: Schema.ConstraintCodec<O, unknown>
}

export interface View<S, V, O = never> {
  readonly match: string
  /** Whose view this is, or null for that of a spectator. */
  readonly player: Player.Info | null
  readonly tick: number
  readonly shared: S
  readonly owner: O | undefined
  readonly entities: readonly { readonly id: string; readonly value: V }[]
}

export interface Limits {
  /** Number of published snapshots retained per connection. Defaults to 32. */
  readonly history?: number
  readonly maxEntities?: number
  readonly maxPacketBytes?: number
}

/**
 * What a view selects out of one committed state. `T` is what the authority commits, a `Replica.Commit`.
 */
export type Projection<T, P extends string, X, S, V, O> = Limits & {
  /** Publish once per N confirmed ticks. The first snapshot is immediate. */
  readonly every?: number
  /** Force a full snapshot after this many simulation ticks. Defaults to 120. */
  readonly keyframeEvery?: number
  readonly shared: (state: T) => S
} & ([V] extends [never] ? { readonly entities?: never } : EntityProjection<T, P, X, V>)
  & ([O] extends [never] ? { readonly owner?: never } :
    { readonly owner: (state: T, recipient: Recipient<P>) => O })

/** A confirmed member identity and the slot that is theirs until they leave. */
export interface Recipient<P extends string> {
  readonly player: P
  readonly slot: number
  readonly member: Player.Id
}

export interface EntityProjection<T, P extends string, X, V> {
  /** Supply candidates directly from the model, ECS or spatial index. Null denotes a spectator. */
  readonly entities: (state: T, player: P | null) => Iterable<X>
  /** Stable network identity, including a generation if identifiers can be reused. */
  readonly id: (item: X) => string
  /** Evaluated once per view. Only explicitly included items reach entity projection. */
  readonly interest: (state: T, player: P | null) => (item: X, known: boolean) => boolean
  readonly entity: (item: X, state: T, player: P | null) => V
}

/** Public view definition. Only server code needs to supply the projection. */
export interface Definition<S, V, O, Id extends string = string> extends Contract<S, V, O, Id> {
  /**
   * Project the commits of a match. Give the result to `Room.open` as `shows`, and every machine in that room receives
   * this view of its own players instead of the game.
   */
  readonly project: <G extends Shape, R, X = never>(
    game: Game<G, R>, options: SessionProjection<G, X, S, V, O>
  ) => Projector<Game<G, R>, S, V, O, Id>
}

/** One commit of a session, as a projection reads it. */
export interface Commit<out G extends Shape = Shape> {
  readonly tick: number
  /** The ids of everybody in the match, in slot order. */
  readonly roster: readonly Player.Id[]
  /** What the game `shows`. */
  readonly model: G["model"]
  /**
   * Ask the root of the game something. The authority sees all of it, private parts included: deciding what leaves it is
   * what the projection is for.
   */
  readonly read: <A>(what: (root: G["root"]) => A | Effect.Effect<A, Unknown, any>) => A
}

/** A single connection's encoder. Control packets can acknowledge a sent snapshot or request a full refresh. */
export interface Publisher<T> {
  /** Names the snapshots of this encoder. Each control packet for it says the same name. */
  readonly stream: string
  readonly snapshot: (state: T) => string | undefined
  readonly control: (packet: string) => boolean
}

export interface Plan<T, P extends string> {
  /** `accepted` is the player's last command id the host accepted, so a reconnecting player numbers above it. */
  readonly open: (match: string, player: P | null, accepted?: number, generation?: number) => Publisher<T>
}

export interface Update {
  readonly _tag: "Full" | "Delta" | "Stale" | "Resync"
  readonly tick: number
  readonly reply: string
}
