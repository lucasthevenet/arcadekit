import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import { InvalidCheckpoint, type Refused } from "./internal/errors.js"
import {
  type Args, type Closed, compiledOf, type Game, type PageServicesOf, type ServicesOf, type Shape, type ShapeOf
} from "./internal/kernel/game.js"
import * as Kernel from "./internal/kernel/session.js"
import { adopt, type Current, type Kind, type Live, Making, pageOf } from "./internal/node/tree.js"
import type { Following, Match, Opened, Watched } from "./internal/page/match.js"
import { overheard } from "./internal/sources.js"
import type { Deferred, Listens, OnPage } from "./Node.js"
import type * as Policy from "./Policy.js"
import type { Contract } from "./replication/model.js"
import type { Projector } from "./replication/session.js"
import type { Connection, Failure } from "./transport/connection.js"

export {
  Desync, InvalidCheckpoint, NodeFailed, PolicyBusy, type Refusal, Refused, TickFailed, WindowExceeded
} from "./internal/errors.js"
export type { Fact, Link, Paused, State } from "./internal/kernel/records.js"
export type { Correction, Progress } from "./internal/kernel/timeline.js"
export type { Following, Held, Match, Playing, Watched } from "./internal/page/match.js"

/** What a page holds of a match of this game, to pass it to the nodes that show it: `Session.MatchOf<typeof Race>`. */
export type MatchOf<G> = Match<ShapeOf<G>>

/**
 * A session a host drives itself. `read` asks about the predicted commit, and `confirmed` is the one every peer agrees on.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export interface Running<E = never, R = never, out S extends Shape = Shape> extends Kernel.Running<E, R, S> {}

/** Opens the links of a page. */
export interface Connects {
  /**
   * Open a link to the `Room` of `arcadekit/server` with this name. The scope is that of the match, so close the link with
   * it. The match greets the room on it, with what it wants to play and its `pass`, so there is no first message to write.
   * Fail with `Session.Refused` to say no before there is a link.
   */
  readonly connect: (room: string) => Effect.Effect<Connection, Failure | Refused, Scope.Scope>
}

/**
 * The way to a room. Provided by a Layer: a WebSocket, WebRTC, a worker or a test network.
 *
 * Until the room answers, the link of the match is `connecting` and there is no game to read. A link that is lost, or
 * that disagrees with its peers, says why. One that the room does not want is `refused`, with the reason.
 *
 * @example
 * ```ts
 * import { Layer } from "effect"
 * import { Session } from "arcadekit"
 * import { Transport } from "arcadekit/transport"
 *
 * export const Rooms = Layer.succeed(Session.Transport, {
 *   connect: room => Transport.connect(`wss://play.example/rooms/${encodeURIComponent(room)}`)
 * })
 * ```
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export class Transport extends Context.Service<Transport, Connects>()("arcadekit/Session/Transport") {}

/** Asks the page to have the actions of a match, because a match hears nothing that its page does not sample. */
export type Samples<Ids extends string | undefined> = string extends Ids ? never : Ids extends string ? Listens<Ids> : never

/** This machine runs the match alone. */
export interface Here {
  readonly _tag: "Here"
  readonly seed?: number
  /**
   * Keep at least this many players in the match. Nobody is at the controls of those without a seat, so `Player.here` is
   * false for them, and a bot can play. A seat that is added later takes over the first of them as it stands.
   */
  readonly fill?: number
  /**
   * A checkpoint to go on from. The seed and the tick come from it, and the seats of this machine take its players in the
   * order of their slots. One that does not belong to this game leaves the match closed, with a link that is `refused`.
   */
  readonly resume?: string
}

/** The match is in a room, and another machine is its authority. */
export interface InRoom {
  readonly _tag: "Room"
  readonly room: string
  /** Says who this is, for the server to check. Its form is yours. */
  readonly pass?: Schema.Json
}

/** Where a match runs. It is JSON, so a screen takes it as a prop and does not know which one it is. */
export type Place = Here | InRoom

/**
 * A match that this machine runs alone.
 *
 * @example
 * ```ts
 * import { Session } from "arcadekit"
 *
 * export const practice = Session.here({ fill: 4 })
 * ```
 *
 * @category Places
 * @since 1.0.0-alpha.3
 */
export const here = (options: Omit<Here, "_tag"> = {}): Here => Object.freeze({ _tag: "Here", ...options })

/**
 * A match in a room. The page joins it through its `Session.Transport`.
 *
 * @example
 * ```ts
 * import { Session } from "arcadekit"
 *
 * export const harbor = Session.room("harbor", { pass: { token: "t" } })
 * ```
 *
 * @category Places
 * @since 1.0.0-alpha.3
 */
export const room = (name: string, options: { readonly pass?: Schema.Json } = {}): InRoom =>
  Object.freeze({ _tag: "Room", room: name, ...options })

/** Asks for the way to a room, when the match may be in one. */
type Way<P> = P extends InRoom ? Transport : never
/** What the game asks of the page. In a room it is the room that runs what `Known.server` leaves to it. */
type Asked<P, G> = P extends InRoom ? PageServicesOf<G> : ServicesOf<G>

const session = (node: Live, game: Game | undefined, at: Place, options: {
  readonly props?: unknown; readonly lead?: number; readonly playing?: unknown
}): Kernel.Plan => {
  const { _tag, ...place } = at, { props, lead } = options, { length } = pageOf(node).seats
  // Not every seat of the page has to fit into the game when `playing` picks some, or when the room does.
  const chosen = _tag === "Room" || options.playing !== undefined
  const seats = chosen && game ? Math.min(length, compiledOf(game).players ?? length) : length
  return Kernel.declare(game as Game, _tag === "Here" ? "local" : game ? "online" : "replica", {
    ...place, props, seats, ...(lead !== undefined && { lead })
  }).session
}

const hold = (name: string, opened: (node: Live) => Opened, following: unknown) => adopt({
  key: "Session", make: () => Effect.map(Making, node => pageOf(node).hold(node, opened(node), following))
} satisfies Kind, name, {})

/**
 * Open a match as a child of this node of a page. It advances with the page, and it closes with the node: a match at home
 * ends, and a machine that shares one leaves the room.
 *
 * `at` says where it runs, which is `Session.here()` when it is left out. The rest of the page is the same for both, so one
 * screen serves practice at home and a match in a room. The page needs the controls of the game in its layer.
 *
 * `playing` and `frozen` are what the page can change while the match runs. Each is read before every tick, and it can ask
 * for the nodes above. The props are a wish when the match is in a room: those of the room win.
 *
 * The game gets the services that are around this call, such as a solver from `Effect.provideService`, and no node of the
 * page. In a room every machine provides its own, so they have to give the same answers.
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
 *     const match = yield* Session.add("Match", Game, { at: Session.here({ seed: 7 }), frozen: paused.get })
 *     return { match, pause: paused.set(true) }
 *   })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const add: {
  <S extends Shape, R, P extends Place = Here, R2 = never>(
    name: string, game: Game<S, R> & Closed<R>, ...options: Args<S, Following<R2> & { readonly at?: P }>
  ): Effect.Effect<Match<S>, never,
    Making | Current | OnPage | Samples<S["listens"]> | Asked<P, Game<S, R>> | Deferred<R2> | Way<P>>
} = ((name: string, game: Game, options: Following & { readonly at?: Place; readonly props?: unknown } = {}) =>
  hold(name, node => ({ game, session: session(node, game, options.at ?? here(), options) }), options)) as never

/**
 * Open a match that this page sees only through a view of `Replica.define`, such as a game with secrets. `view` of the
 * match is what the player of a branch may know, and `views` are those of everybody at this machine.
 *
 * With the view alone the match has to be in a room, and this machine never holds its rules. With the projection, which
 * `project` makes, it can also be at home, which is where it is without `at`. The machine runs the game then, so a screen
 * for a room works for practice as well, and nothing is hidden from whoever owns the machine.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Node, Session } from "arcadekit"
 * import { Replica } from "arcadekit/replication"
 *
 * const Standings = Replica.define({ name: "Standings", version: 1, shared: Schema.Int })
 *
 * export class Stand extends Node.Service<Stand>()("Stand", {
 *   make: Effect.gen(function*() {
 *     const match = yield* Session.watch("Match", Standings, { at: Session.room("harbor") })
 *     return { match }
 *   })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const watch: {
  <S extends Shape, R, V1, V, O, Id extends string, P extends Place = Here, R2 = never>(
    name: string, view: Projector<Game<S, R>, V1, V, O, Id> & Closed<R>,
    ...options: Args<S, Following<R2> & { readonly at?: P; readonly lead?: number }>
  ): Effect.Effect<Watched<V1, V, O>, never,
    Making | Current | OnPage | Samples<Id> | ServicesOf<Game<S, R>> | Deferred<R2> | Way<P>>
  <S, V, O, Id extends string = string, R2 = never>(
    name: string, view: Contract<S, V, O, Id>,
    options: Following<R2> & {
      readonly at: InRoom
      /** How far ahead of the newest view this machine sends its frames, so they arrive in time. Eight ticks by default. */
      readonly lead?: number
    }
  ): Effect.Effect<Watched<S, V, O>, never, Making | Current | OnPage | Samples<Id> | Transport | Deferred<R2>>
} = ((
  name: string, what: Projector<Game> | Contract<unknown, unknown, unknown>,
  options: Following & { readonly at?: Place; readonly props?: unknown; readonly lead?: number } = {}
) => hold(name, node => {
  const at = options.at ?? here()
  if (!("bind" in what)) return { view: what, session: session(node, undefined, at, options) }
  return at._tag === "Room" ? { view: what.view, session: session(node, undefined, at, options) }
    : { view: what.view, game: what.game, through: what, session: session(node, what.game, at, options) }
}, options)) as never

export interface RunOptions<E = never, R = never> extends Omit<Here, "_tag"> {
  /** How many of the players have a person at the controls. One by default, and none for a match of bots with `fill`. */
  readonly people?: number
  readonly policies?: readonly Policy.Authority<E, R>[]
  /** Record every tick, for a replay. */
  readonly record?: boolean
  /** How many ticks lie between two checkpoints of a recording, 60 by default. */
  readonly checkpointInterval?: number
  /** Seconds one tick stands for. A game that names its `rate` has its own, and refuses another one. */
  readonly dt?: number
}

/**
 * Run a match headless, for a test or a tool. The players are called `"0"`, `"1"` and so on, and `tick` takes a frame for
 * each of them.
 *
 * It opens in the program that yields it, which provides the solver of a game with physics. A checkpoint that does not
 * belong to the game fails with `InvalidCheckpoint`.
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
 * export const counted = Effect.gen(function*() {
 *   const match = yield* Session.run(Node.simulation(Counter), { people: 2 })
 *   yield* match.tick()
 *   return match.read(counter => counter.ticks)
 * })
 * ```
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export const run = <S extends Shape, R, E = never, R2 = never>(
  game: Game<S, R> & Closed<R>, ...options: Args<S, RunOptions<E, R2>>
): Effect.Effect<Running<E, R2, S>, InvalidCheckpoint, ServicesOf<Game<S, R>>> =>
  overheard(Effect.contextWith((services: Context.Context<never>) => {
    const { people = 1, policies, record, checkpointInterval, dt, ...rest } = (options[0] ?? {}) as RunOptions<E, R2>
    try {
      return Effect.succeed(Kernel.open<E, R2, S>(Kernel.declare(game as Game<S, R>, "local", { ...rest, seats: people }), services, {
        ...(policies && { policies }), ...(record !== undefined && { record }),
        ...(checkpointInterval !== undefined && { checkpointInterval }), ...(dt !== undefined && { dt })
      }))
    } catch (cause) {
      return cause instanceof InvalidCheckpoint ? Effect.fail(cause) : Effect.die(cause)
    }
  })) as never
