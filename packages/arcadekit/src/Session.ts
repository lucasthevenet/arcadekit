import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type { Mapping } from "./input/map.js"
import { InvalidCheckpoint } from "./internal/errors.js"
import * as Kernel from "./internal/kernel/session.js"
import { reads, type Reads } from "./internal/kernel/reading.js"
import type { State } from "./internal/kernel/records.js"
import type { Received, Shown } from "./replication/model.js"
import type * as Scene from "./Scene.js"
import type { Connection, Failure } from "./transport/connection.js"

export {
  Desync, InvalidCheckpoint, InvalidState, InvariantViolation, PolicyBusy, TickFailed, WindowExceeded
} from "./internal/errors.js"
export type { Plan, Child, OpenOptions } from "./internal/kernel/session.js"
export type { Paused } from "./internal/kernel/records.js"
export type { Reads } from "./internal/kernel/reading.js"

type Root = Scene.Shape & { readonly tier: "simulation" }

/**
 * A session a host drives itself. `model` and `world` read the predicted commit.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export interface Running<E = never, R = never> extends Kernel.Running<E, R> {}

/**
 * Read one commit of a session by contract. `session.model` reads the prediction, which is what a game draws. Use this
 * for the commit every peer agrees on.
 *
 * @example
 * ```ts
 * import { Scene, Session } from "arcadekit"
 * import { Effect, Schema } from "effect"
 *
 * const Counter = Scene.simulation({ name: "Counter", model: Schema.Struct({ ticks: Schema.Int }) })
 * const CounterLogic = Counter.logic({ init: () => ({ ticks: 0 }), step: $ => $.evolve({ ticks: n => n + 1 }) })
 *
 * const program = Effect.gen(function*() {
 *   const session = yield* Session.run(Session.local(CounterLogic))
 *   yield* session.tick()
 *   return Session.at(session.confirmed).model(Counter)?.ticks
 * })
 * ```
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export const at = (commit: State): Reads => reads(() => commit)

/** How the frames of this machine enter a session. */
interface Submission {
  /**
   * What `Input.map` makes of this machine's frames before the session is sent them. The option is live, so it may
   * close over the model of the scene that selects the session: the yaw of its camera, or an inverted stick. The tree
   * applies it. A session a host drives itself takes its frames as they are.
   */
  readonly input?: Mapping
}

export interface LocalOptions extends Submission {
  /** Seat n plays roster slot n. The option is live: raising it admits a player, lowering it lets one leave. */
  readonly seats?: number
  readonly seed?: number
  /** Stop the clock. The option is live. A match that others share asks its room instead: see `OnlineOptions`. */
  readonly frozen?: boolean
  /**
   * A checkpoint to resume from instead of running `init`. The seed, the roster and the tick come from it,
   * so `seed` is ignored. A checkpoint that does not follow from this logic leaves the subtree unmounted and the
   * link `rejected`; the tree reads the reason through `h.links`.
   */
  readonly resume?: string
}

export interface OnlineOptions extends Submission {
  /** The room to join. Another room is another session: the tree leaves this one and joins that, as under a new `key`. */
  readonly room: string
  readonly seats?: number
  /**
   * Ask the room to pause the match for everybody, for as long as this is true. The option is live, so a menu that opens
   * pauses the match and one that closes lets it go on. The host decides: it has to allow a pause, and it gives each
   * member a limited time. `h.links` says who holds the match in `paused`. A spectator pauses nothing.
   */
  readonly frozen?: boolean
}

/**
 * Mount a simulation under a local scene. The session owns the clock, the seed, the roster, the player frames and
 * the checkpoint of that subtree. Removing the child or changing its key ends the session.
 *
 * @example
 * ```ts
 * import { Scene, Session } from "arcadekit"
 * import { Schema } from "effect"
 *
 * const Counter = Scene.simulation({ name: "Counter", model: Schema.Struct({ ticks: Schema.Int }) })
 * const CounterLogic = Counter.logic({ init: () => ({ ticks: 0 }), step: $ => $.evolve({ ticks: n => n + 1 }) })
 *
 * export const game = Session.local(CounterLogic, { seats: 2, seed: 7 })
 * ```
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function local<S extends Root, U, B, R>(
  logic: Scene.Logic<S, U, B, R> & Scene.Closed<R>,
  ...options: {} extends Scene.Placement<S> ? [options?: Scene.Placement<S> & LocalOptions]
    : [options: Scene.Placement<S> & LocalOptions]
): Kernel.Child<Scene.Logic<S, U, B, R>> {
  return Kernel.declare(logic as Scene.AnyLogic, "local", (options[0] ?? {}) as never) as
    Kernel.Child<Scene.Logic<S, U, B, R>>
}

/**
 * What a tree asks a room for: the child it selected, as far as another machine can read it.
 *
 * A server that opens a match for its first player learns from `scene` and `props` which one to open. They come from a
 * client, so the server checks both before it uses them. Once a match runs, its host's own props are the props of every
 * machine in it, whatever a machine asked for.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export interface Asked {
  /** Stations of this machine that want to play. A replicated child may ask for none, to be shown the match only. */
  readonly seats: number
  /** The name of the scene of that child. For `Session.replica` it is the name of the view. */
  readonly scene: string
  /** The props of that child as JSON, encoded with the schema of the scene. `{}` when the scene declares none. */
  readonly props: Schema.Json
}

/**
 * What a room gave one machine: the link it speaks on and the roster member it plays.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export interface Joined {
  /** A reliable link to whoever hosts the match. What the host sends has to arrive in order. */
  readonly connection: Connection
  /** The roster member this machine plays, or `null` to watch the match without a station in it. */
  readonly member: string | null
  /** Which station of this machine plays that member. Seat 0 by default. */
  readonly seat?: number
  /** The build signature both ends must agree on, when the room knows it. */
  readonly signature?: string
  /** How many members the match holds, when the room knows before the host says. */
  readonly maxPlayers?: number
  /**
   * How many ticks this machine may predict ahead of the confirmed one. Twelve by default. It is the `maxPrediction` of
   * the host: a machine that is told another value is refused, and its link says so. A replica predicts nothing.
   */
  readonly maxPrediction?: number
}

/**
 * Joins a room and exchanges player frames. Provided by a Layer: a WebSocket, WebRTC or a test network.
 *
 * A tree with a `Session.online` child asks for the room the child named, and asks again when the child names another.
 * It says which scene it wants to play there and with which props. A room that needs neither ignores them.
 * Until the room answers, the session's subtree is not mounted and `h.links` reports it as `connecting`. A link that
 * is lost or disagrees with its peers unmounts the subtree again and leaves the reason on the link.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export class Transport extends Context.Service<Transport, {
  readonly join: (
    room: string, options: Asked
  ) => Effect.Effect<Joined, Failure, Scope.Scope>
}>()("arcadekit/Session/Transport") {}

/**
 * The same simulation, predicted here and corrected by rollback when remote frames arrive.
 *
 * Its own views draw what it predicts. Local scenes read and hear what it has confirmed, which no rollback takes back.
 * Each finds the other state under a name: `h.confirmed` inside the session, `$.predicted` and `h.predicted` outside.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function online<S extends Root, U, B, R>(
  logic: Scene.Logic<S, U, B, R> & Scene.Closed<R>,
  options: Scene.Placement<S> & OnlineOptions
): Kernel.Child<Scene.Logic<S, U, B, R | Transport>> {
  return Kernel.declare(logic as Scene.AnyLogic, "online", options as never) as
    Kernel.Child<Scene.Logic<S, U, B, R | Transport>>
}

export interface ReplicaOptions extends Submission {
  /** The room to watch or play in. Another room is another session: the tree leaves this one and joins that. */
  readonly room: string
  /** Stations of this machine, as `Session.online` counts them. Zero asks the room to be shown the match only. */
  readonly seats?: number
  /**
   * How far ahead of the newest view received this peer sends its frames, so they reach the authority before it
   * confirms those ticks. Eight by default. A slower link wants more.
   */
  readonly lead?: number
  /** Ask the room to pause the match for everybody, as `frozen` of `Session.online` does. */
  readonly frozen?: boolean
  /** Tells two children of one parent in one room apart. Changing it closes the link and asks the room again. */
  readonly key?: string | number
}

/**
 * Show a match this machine is not allowed to simulate. The authority projects its committed tree for this member
 * alone, and the node this mounts holds the newest view received, drawn by a view like any other node. The frames of
 * this machine still travel to the authority, through the same wire and the same seat a `Session.online` child uses.
 *
 * It is the one session a peer never runs: without the checkpoint, the seed and the private models of the other
 * members there is nothing here to predict from, which is exactly the point.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { Session } from "arcadekit"
 * import { Replica } from "arcadekit/replication"
 *
 * const Standings = Replica.define({ name: "Standings", version: 1, shared: Schema.Int })
 *
 * export const watching = Session.replica(Standings.scene, { room: "harbor" })
 * ```
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function replica<S, V, O>(
  scene: Received<S, V, O>, options: ReplicaOptions
): Kernel.Child<Scene.Logic<Shown<S, V, O>, readonly [], {}, Transport>> {
  return Kernel.declare(scene as Scene.AnyLogic, "replica", options) as
    Kernel.Child<Scene.Logic<Shown<S, V, O>, readonly [], {}, Transport>>
}

/**
 * Run a session headless. A local scene that selects the same child opens the same session, so this is the whole seam
 * between a session and whatever hosts it.
 *
 * It opens in the program that yields it, which provides the solver of a scene with physics. A `resume` or a
 * `checkpoint` that does not follow from the logic fails with `InvalidCheckpoint`.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function run<L extends Scene.AnyLogic, E = never, R = never>(
  child: Kernel.Child<L>, options: Kernel.OpenOptions<E, R> = {}
): Effect.Effect<Running<E, R>, InvalidCheckpoint, Exclude<Scene.ServicesOf<L>, Transport>> {
  return Effect.contextWith((services: Context.Context<Exclude<Scene.ServicesOf<L>, Transport>>) => {
    try {
      return Effect.succeed(Kernel.open<E, R>(child as Kernel.Child<Scene.AnyLogic>, services, options))
    } catch (cause) {
      return cause instanceof InvalidCheckpoint ? Effect.fail(cause) : Effect.die(cause)
    }
  })
}
