import * as Data from "effect/Data"
import type * as Schema from "effect/Schema"
import type * as Message from "../Message.js"
import type * as Player from "../Player.js"
import type * as Scene from "../Scene.js"
import type { Projector, SessionProjection } from "./session.js"

export class Failure extends Data.TaggedError("ReplicationFailure")<{
  readonly reason: "protocol" | "malformed" | "projection" | "limit"
  readonly cause?: unknown
}> {}

/** A message a player may send. */
export type Command = Message.Any & { readonly source: "player" }

export interface Contract<S, V = never, O = never> {
  /** Stable application protocol name. Bump version whenever the wire format changes. */
  readonly name: string
  readonly version: number
  readonly shared: Schema.ConstraintCodec<S, unknown>
  /**
   * The player messages a peer may send. A view of the replica raises one, and the host hands it to the scene of the
   * simulation that accepts it: the one the player owns, or else the first shared one.
   */
  readonly messages?: readonly Command[]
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

/**
 * What a view selects out of one committed state. `T` is whatever the authority commits: an old scene's state, or a
 * kernel session's `Replica.Commit`, which reads the committed tree by contract.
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

/** A confirmed member identity and the label of the seat they currently hold. */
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

export interface Authority<D extends Scene.Spec, P extends string> {
  readonly signature: string
  readonly players: readonly P[]
  readonly scene: Scene.Scene<D>
}

/** A projection can be defined before the match acquires its seats. */
export interface ProjectionPlan<D extends Scene.Spec> {
  readonly bind: <P extends string>(authority: Authority<D, P>) => Plan<Scene.State<D>, P>
}

/** Public view definition. Only server code needs to supply the projection. */
export interface Definition<S, V, O, M extends readonly Command[] = readonly []> extends Contract<S, V, O> {
  readonly make: {
    <D extends Scene.Spec, P extends string, X>(options: { readonly game: Authority<D, P> } &
      Projection<Scene.State<NoInfer<D>>, NoInfer<P>, X, S, V, O>): Plan<Scene.State<D>, P>
    <D extends Scene.Spec, X = never>(options: { readonly scene?: Scene.Scene<D> } &
      Projection<Scene.State<D>, string, X, S, V, O>): ProjectionPlan<D>
  }
  /**
   * Project the commits of a kernel session. `SessionHost.host(..., { replication })` installs the result, and from
   * then on each peer of that host receives this view of its own member instead of the committed tree.
   */
  readonly project: <L extends Scene.AnyLogic, X = never>(
    logic: L, options: SessionProjection<Scene.ShapeOfLogic<NoInfer<L>>["model"], X, S, V, O>
  ) => Projector<L>
  /** The scene a peer of such a session shows. One value per definition, so a view and a child name the same scene. */
  readonly scene: Received<S, V, O, M>
}

type ShapeIn<C> = C extends Scene.Contract<infer S> ? S : never
type Keyed<C> = ShapeIn<C>["key"] extends undefined ? [] : [key: ShapeIn<C>["key"]]

/**
 * One commit of a kernel session, as a projection reads it: the tick, the roster and the committed tree addressed by
 * contract, exactly as a scene reads its neighbours.
 */
export interface Commit<M> {
  readonly tick: number
  /** Members of the match in slot order. */
  readonly roster: readonly Player.Id[]
  /** The model of the simulation's root scene. */
  readonly model: M
  /**
   * The committed model of one scene of the simulation. A collection takes the key of one member. The authority sees
   * every model whole, private parts included: deciding what leaves it is what the projection is for.
   */
  readonly get: <C extends Scene.AnyContract>(scene: C, ...key: Keyed<C>) => ShapeIn<C>["model"] | undefined
  /** Every member of a collection, by key. */
  readonly all: <C extends Scene.AnyContract>(scene: C) => ReadonlyMap<ShapeIn<C>["key"], ShapeIn<C>["model"]>
}

/**
 * The scene a replicated peer shows: a node of the simulation's tier whose model is the newest view received. No tick
 * fills it, so it has no logic of its own; the link does, which is what keeps a replicated peer from simulating.
 */
export interface Shown<S, V, O, M extends readonly Command[] = readonly []> extends Scene.Shape {
  readonly name: string
  readonly tier: "simulation"
  readonly key: undefined
  readonly props: {}
  readonly model: View<S, V, O>
  readonly message: M[number]["Type"]
  readonly submits: M[number]["Type"]
  readonly authorizes: never
  readonly event: never
  readonly input: {}
  readonly shares: View<S, V, O>
  readonly world: undefined
  readonly writer: undefined
}

/** The logic of that scene. `Session.replica` mounts it and a view draws it, and neither runs it. */
export type Received<S, V, O, M extends readonly Command[] = readonly []> = Scene.Logic<Shown<S, V, O, M>, readonly [], {}, never>

/** A single connection's encoder. Control packets can acknowledge a sent snapshot or request a full refresh. */
export interface Publisher<T> {
  readonly snapshot: (state: T) => string | undefined
  readonly control: (packet: string) => boolean
}

export interface Plan<T, P extends string> {
  readonly signature: string
  /** `accepted` is the player's last command id the host accepted, so a reconnecting player numbers above it. */
  readonly open: (match: string, player: P | null, accepted?: number, generation?: number) => Publisher<T>
}

export interface Update {
  readonly _tag: "Full" | "Delta" | "Stale" | "Resync"
  readonly tick: number
  readonly reply: string
}
