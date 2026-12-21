import * as Data from "effect/Data"
import type * as Schema from "effect/Schema"
import type * as Message from "../Message.js"
import type * as Player from "../Player.js"
import type * as Scene from "../Scene.js"

export class Failure extends Data.TaggedError("ReplicationFailure")<{
  readonly reason: "protocol" | "malformed" | "projection" | "limit"
  readonly cause?: unknown
}> {}

export interface Contract<S, V = never, O = never> {
  /** Stable application protocol name. Bump version whenever the wire format changes. */
  readonly name: string
  readonly version: number
  readonly shared: Schema.ConstraintCodec<S, unknown>
  /** Public commands accepted by the authority, when declared separately from its scene. */
  readonly messages?: readonly (Message.Any & { readonly source: "player" })[]
  readonly entity?: Schema.ConstraintCodec<V, unknown>
  readonly owner?: Schema.ConstraintCodec<O, unknown>
  /** Blend continuous fields of an entity that stayed visible between ticks. */
  readonly interpolate?: (from: NoInfer<V>, to: NoInfer<V>, alpha: number) => V
}

export interface View<S, V, O = never> {
  readonly match: string
  readonly player: string | null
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

export type Projection<D extends Scene.Spec, P extends string, X, S, V, O> = Limits & {
  /** Publish once per N confirmed ticks. The first snapshot is immediate. */
  readonly every?: number
  /** Force a full snapshot after this many simulation ticks. Defaults to 120. */
  readonly keyframeEvery?: number
  readonly shared: (state: Scene.State<D>) => S
} & ([V] extends [never] ? { readonly entities?: never } : EntityProjection<D, P, X, V>)
  & ([O] extends [never] ? { readonly owner?: never } :
    { readonly owner: (state: Scene.State<D>, recipient: Recipient<P>) => O })

/** A confirmed member identity and the label of the seat they currently hold. */
export interface Recipient<P extends string> {
  readonly player: P
  readonly slot: number
  readonly member: Player.Id
}

export interface EntityProjection<D extends Scene.Spec, P extends string, X, V> {
  /** Supply candidates directly from the model, ECS or spatial index. Null denotes a spectator. */
  readonly entities: (state: Scene.State<D>, player: P | null) => Iterable<X>
  /** Stable network identity, including a generation if identifiers can be reused. */
  readonly id: (item: X) => string
  /** Evaluated once per view. Only explicitly included items reach entity projection. */
  readonly interest: (state: Scene.State<D>, player: P | null) => (item: X, known: boolean) => boolean
  readonly entity: (item: X, state: Scene.State<D>, player: P | null) => V
}

export interface Authority<D extends Scene.Spec, P extends string> {
  readonly signature: string
  readonly players: readonly P[]
  readonly scene: Scene.Scene<D>
}

/** A projection can be defined before the match acquires its seats. */
export interface ProjectionPlan<D extends Scene.Spec> {
  readonly bind: <P extends string>(authority: Authority<D, P>) => Plan<D, P>
}

/** Public view definition. Only server code needs to supply the projection. */
export interface Definition<S, V, O> extends Contract<S, V, O> {
  readonly make: {
    <D extends Scene.Spec, P extends string, X>(options: { readonly game: Authority<D, P> } &
      Projection<NoInfer<D>, NoInfer<P>, X, S, V, O>): Plan<D, P>
    <D extends Scene.Spec, X = never>(options: { readonly scene?: Scene.Scene<D> } &
      Projection<D, string, X, S, V, O>): ProjectionPlan<D>
  }
}

/** A single connection's encoder. Control packets can acknowledge a sent snapshot or request a full refresh. */
export interface Publisher<D extends Scene.Spec> {
  readonly snapshot: (state: Scene.State<D>) => string | undefined
  readonly control: (packet: string) => boolean
}

export interface Plan<D extends Scene.Spec, P extends string> {
  readonly signature: string
  /** `accepted` is the player's last command id the host accepted, so a reconnecting player numbers above it. */
  readonly open: (match: string, player: P | null, accepted?: number, generation?: number) => Publisher<D>
}

export interface Update {
  readonly _tag: "Full" | "Delta" | "Stale" | "Resync"
  readonly tick: number
  readonly reply: string
}
