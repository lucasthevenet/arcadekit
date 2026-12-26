import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import { InvalidCheckpoint } from "./internal/errors.js"
import type { Args, Closed, Game, Placement, ServicesOf, Shape, ShapeOf } from "./internal/kernel/game.js"
import * as Kernel from "./internal/kernel/session.js"
import { adopt, type Current, type Kind, Making, pageOf } from "./internal/node/tree.js"
import type { Following, Match, Watched } from "./internal/page/match.js"
import type { Deferred, Listens, OnPage } from "./Node.js"
import type { Contract } from "./replication/model.js"
import type { Connection, Failure } from "./transport/connection.js"

export {
  Desync, InvalidCheckpoint, NodeFailed, PolicyBusy, TickFailed, WindowExceeded
} from "./internal/errors.js"
export type { Child, OpenOptions, Plan } from "./internal/kernel/session.js"
export type { Fact, Link, Paused, State } from "./internal/kernel/records.js"
export type { Following, Match, Watched } from "./internal/page/match.js"

/** What a page holds of a match of this game, to pass it to the nodes that show it: `Session.MatchOf<typeof Race>`. */
export type MatchOf<G> = Match<ShapeOf<G>>

/**
 * A session a host drives itself. `read` asks about the predicted commit, and `confirmed` is the one every peer agrees on.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export interface Running<E = never, R = never, out S extends Shape = Shape> extends Kernel.Running<E, R, S> {}

export interface LocalOptions {
  /** Seat n plays roster slot n. One by default. It can be zero when `fill` is not. */
  readonly seats?: number
  /**
   * Keep at least this many players in the match. Nobody is at the controls of those without a seat, so `Player.here` is
   * false for them, and a bot can play. A seat that is added later takes over the first of them as it stands.
   */
  readonly fill?: number
  readonly seed?: number
  /** Start with the clock stopped. `Session.add` can stop it and let it go on. */
  readonly frozen?: boolean
  /**
   * A checkpoint to go on from. The seed, the roster and the tick come from it, so `seed` is ignored. On a page, one
   * that does not belong to this game leaves the session closed, with a link that is `rejected` and says why.
   */
  readonly resume?: string
}

export interface OnlineOptions {
  /** The room to join. */
  readonly room: string
  /**
   * On a page, the players at this machine. On a host, the members the match always has. `Player.here` is false for one
   * while nobody has taken it, so a bot can play until somebody comes. One by default.
   */
  readonly seats?: number
}

export interface ReplicaOptions {
  /** The room to watch or play in. */
  readonly room: string
  /** Stations of this machine, as `Session.online` counts them. Zero asks the room to be shown the match only. */
  readonly seats?: number
  /**
   * How far ahead of the newest view received this peer sends its frames, so they reach the authority before it
   * confirms those ticks. Eight by default. A slower link wants more.
   */
  readonly lead?: number
}

/**
 * A match this machine runs alone. It is data: `Session.add` opens it for as long as a node of a page lives, and
 * `Session.run` opens it headless.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Session } from "arcadekit"
 *
 * class Counter extends Node.Service<Counter>()("Counter", {
 *   make: Effect.gen(function*() {
 *     const ticks = yield* Node.state(0)
 *     yield* Node.process(ticks.update(n => n + 1))
 *     return { ticks: ticks.get }
 *   })
 * }) {}
 *
 * export const game = Session.local(Node.simulation(Counter), { seats: 2, seed: 7 })
 * ```
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function local<S extends Shape, R>(
  game: Game<S, R> & Closed<R>, ...options: Args<S, LocalOptions>
): Kernel.Child<S, R> {
  return Kernel.declare(game as Game<S, R>, "local", options[0] ?? {})
}

/**
 * What a page asks a room for: the session it opens, as far as another machine can read it.
 *
 * A server that opens a match for its first player learns from `game` and `props` which one to open. They come from a
 * client, so the server checks both before it uses them. Once a match runs, its host's own props are the props of every
 * machine in it, whatever a machine asked for.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export interface Asked {
  /** Stations of this machine that want to play. A replicated session may ask for none, to be shown the match only. */
  readonly seats: number
  /** The name of the game. For `Session.replica` it is the name of the view. */
  readonly game: string
  /** The props of the game as JSON, encoded with their schema when they have one. `{}` when there are none. */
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
 * A node that adds a `Session.online` asks for the room it names, and says which game it wants to play there and with
 * which props. A room that needs neither ignores them. Until the room answers, the link of the session is `connecting`
 * and there is no game to read. A link that is lost, or that disagrees with its peers, says why.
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
 * A match that several machines run, predicted here and corrected by rollback when the frames of the others arrive.
 *
 * Its views draw what it predicts. The page around it reads and hears what is confirmed, which no rollback takes back.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function online<S extends Shape, R>(
  game: Game<S, R> & Closed<R>, options: Placement<S> & OnlineOptions
): Kernel.Child<S, R | Transport> {
  return Kernel.declare(game as Game<S, R>, "online", options)
}

/** Asks the page to have the actions of a match, because a match hears nothing that its page does not sample. */
export type Samples<Ids extends string | undefined> = string extends Ids ? never : Ids extends string ? Listens<Ids> : never

/** A match that another machine runs, as this one is shown it. */
export interface Replica<S, V, O, Id extends string = string> {
  readonly view: Contract<S, V, O, Id>
  readonly session: Kernel.Plan
}

/**
 * Show a match this machine is not allowed to run. The authority projects each commit for this member alone, and
 * `model` of the session holds the newest view received. The frames of this machine still travel to the authority.
 *
 * It predicts nothing: without the checkpoint, the seed and the private state of the other members there is nothing here
 * to predict from, which is the point.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { Session } from "arcadekit"
 * import { Replica } from "arcadekit/replication"
 *
 * const Standings = Replica.define({ name: "Standings", version: 1, shared: Schema.Int })
 *
 * export const watching = Session.replica(Standings, { room: "harbor" })
 * ```
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function replica<S, V, O, Id extends string = string>(
  view: Contract<S, V, O, Id>, options: ReplicaOptions
): Replica<S, V, O, Id> {
  return { view, session: Kernel.declare(undefined as never, "replica", options).session }
}

/**
 * Open a session as a child of this node of a page. It advances with the page, and it closes with the node: the match
 * ends, and a machine that shares it leaves the room.
 *
 * `following` is what the page can change while the match runs. Each entry is read before every tick, and it can ask
 * for the nodes above.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Session } from "arcadekit"
 *
 * class Counter extends Node.Service<Counter>()("Counter", {
 *   make: Effect.gen(function*() {
 *     const ticks = yield* Node.state(0)
 *     yield* Node.process(ticks.update(n => n + 1))
 *     return { ticks: ticks.get }
 *   })
 * }) {}
 * const Game = Node.simulation(Counter)
 *
 * export class Page extends Node.Service<Page>()("Page", {
 *   make: Effect.gen(function*() {
 *     const paused = yield* Node.state(false)
 *     const match = yield* Session.add("Match", Session.local(Game), { frozen: paused.get })
 *     return { match, pause: paused.set(true) }
 *   })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const add: {
  <S extends Shape, R, R2 = never>(
    name: string, session: Kernel.Child<S, R>, following?: Following<R2>
  ): Effect.Effect<Match<S>, never, Making | Current | OnPage | Samples<S["listens"]> | ServicesOf<Game<S, R>> | Deferred<R2>>
  <S, V, O, Id extends string = string, R2 = never>(
    name: string, session: Replica<S, V, O, Id>, following?: Omit<Following<R2>, "seats">
  ): Effect.Effect<Watched<S, V, O>, never, Making | Current | OnPage | Samples<Id> | Transport | Deferred<R2>>
} = ((name: string, session: unknown, following: unknown = {}) => {
  const make = () => Effect.map(Making, node => pageOf(node).hold(node, session, following))
  const kind: Kind = { key: "Session", make }
  return adopt(kind, name, {})
}) as never

/**
 * Run a session headless, for a server or a test.
 *
 * It opens in the program that yields it, which provides the solver of a game with physics. A `resume` or a
 * `checkpoint` that does not belong to the game fails with `InvalidCheckpoint`.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function run<S extends Shape, R, E = never, R2 = never>(
  child: Kernel.Child<S, R>, options: Kernel.OpenOptions<E, R2> = {}
): Effect.Effect<Running<E, R2, S>, InvalidCheckpoint, Exclude<ServicesOf<Game<S, R>>, Transport>> {
  return Effect.contextWith((services: Context.Context<never>) => {
    try {
      return Effect.succeed(Kernel.open<E, R2, S>(child, services, options))
    } catch (cause) {
      return cause instanceof InvalidCheckpoint ? Effect.fail(cause) : Effect.die(cause)
    }
  }) as never
}
