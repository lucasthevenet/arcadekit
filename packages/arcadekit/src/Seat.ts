import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import type { Pressable } from "./input/actions.js"
import type { Controls } from "./input/controls.js"
import { type Bindings, seatBindings } from "./input/rebinding.js"
import { heardAs } from "./internal/node/cell.js"
import { acts, captured, didAny, didOf, own, valuesOf } from "./internal/node/controls.js"
import { Current, Here, type Kind, pageOf } from "./internal/node/tree.js"
import type { Match } from "./internal/page/match.js"
import { chosen, following, named, sat } from "./internal/page/seats.js"
import type { Sent } from "./Message.js"
import type { Class, Either, Making, Observed, OnPage, Open, Owned } from "./Node.js"
import type * as Player from "./Player.js"

/**
 * A place at this machine, from 0, with devices and bindings of its own. It is no player. Who plays from it is another
 * question in every match, and the types keep the two apart.
 */
export const Id = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand("arcadekit/Seat/Id"))
export type Id = typeof Id.Type

/**
 * The seat of whoever has no second controller, which every machine has.
 *
 * @category Seats
 * @since 1.0.0-alpha.3
 */
export const first: Id = Id.make(0)

/** Asks for the branch of a seat, as `Seat.each` makes them. */
export interface Me {
  readonly "~arcadekit/Node": "Seat.each"
}

/**
 * The seat this branch belongs to. It never changes.
 *
 * @category Seats
 * @since 1.0.0-alpha.3
 */
export const Me: Context.Service<Me, { readonly id: Id }> = Here as never

/**
 * Every seat of this machine. `seats` of `Browser.run` says how many there are, and that does not change.
 *
 * @category Seats
 * @since 1.0.0-alpha.3
 */
export const all: Effect.Effect<readonly Id[], never, Current | OnPage> =
  Effect.map(Current, node => pageOf(node).seats as readonly Id[])

/** A match that says whom the seats of this machine play. */
type Played = Pick<Match<any>, "~arcadekit/Match" | "mine">
/** One whose game runs on this machine, alone or together with others, so its nodes are here. */
type Opened = Pick<Match<any>, "~arcadekit/Match" | "mine" | "read">
type Wire<Shape, R> = { readonly wire?: (branch: Shape, seat: Id) => Effect.Effect<void, never, R> }
type Given<Props> = {} extends Props ? { readonly props?: (seat: Id) => Props } : { readonly props: (seat: Id) => Props }
/** What a branch still asks for, below something that gives it a seat. */
type Branch<Self, R> = Exclude<Open<Self, R>, Either<Owned | Me>>
/** The same, where the seat plays somebody. */
type Playing<Self, R> = Exclude<Open<Self, R>, Either<Owned | Me | Player.Me>>

/** The branches that {@link each} keeps. */
export interface Branches<out Shape> {
  /** Those that are there, by seat. */
  readonly all: Effect.Effect<readonly Shape[]>
  /** What one seat has. Nothing, if the branch has ended or the seat does not play. */
  readonly of: (seat: Id) => Effect.Effect<Option.Option<Shape>>
}

/**
 * Keep one branch for each seat of this machine. Every node in it finds out which one that is with {@link Me}, and reads
 * the controls of that seat with `Input.read`, `Input.pressed` and `Input.capture`.
 *
 * With `in`, a seat has a branch for as long as it plays in that match. An online match says whom a seat plays once the
 * room has answered, and the branch comes then. `Player.Me` is that player.
 *
 * `props` runs once for each branch. A branch that frees itself stays away.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node, Seat } from "arcadekit"
 *
 * const Ui = Input.actions("Ui", { Ready: Input.button([Input.key("Enter"), Input.pad("Start")]) })
 *
 * class Place extends Node.Service<Place>()("Place", {
 *   make: Effect.gen(function*() {
 *     const { id } = yield* Seat.Me
 *     const ready = yield* Node.state(false)
 *     yield* Node.connect(Input.pressed(Ui.Ready), () => ready.update(on => !on))
 *     return { id, ready: ready.get }
 *   })
 * }) {}
 *
 * export class Lobby extends Node.Service<Lobby>()("Lobby", { make: Seat.each("Places", Place) }) {}
 * ```
 *
 * @category Seats
 * @since 1.0.0-alpha.3
 */
export function each<Self, Offered, Shape extends Offered, Props, R, R2 = never>(
  name: string, type: Class<Self, Offered, Props, R, string, Shape>,
  options: { readonly in: Played } & Given<NoInfer<Props>> & Wire<Shape, R2>
): Effect.Effect<Branches<Shape>, never, Current | Making | OnPage | R2 | Playing<Self, R>>
export function each<Self, Offered, Shape extends Offered, Props, R, R2 = never>(
  name: string, type: Class<Self, Offered, Props, R, string, Shape>,
  ...options: {} extends Props ? [options?: Alone & Given<NoInfer<Props>> & Wire<Shape, R2>]
    : [options: Alone & Given<NoInfer<Props>> & Wire<Shape, R2>]
): Effect.Effect<Branches<Shape>, never, Current | Making | OnPage | R2 | Branch<Self, R>>
export function each(
  name: string, type: unknown, options: { readonly in?: Played; readonly props?: unknown; readonly wire?: unknown } = {}
): Effect.Effect<Branches<any>, never, any> {
  return sat(name, type as Kind, options.props as never, options.wire as never, options.in?.["~arcadekit/Match"])
}
type Alone = { readonly in?: never }

/**
 * `Node.follow` for what belongs to the people at this machine, such as a HUD. A member follows each game node of this
 * class that is in the branch of a player who sits here, and it is in the branch of that seat. So it has the right car and
 * the right keys, on a couch and online.
 *
 * What has to outlive the game node, such as a result, goes into {@link each} with `in`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node, Player, Seat, Session } from "arcadekit"
 *
 * const Pad = Input.actions("Pad", { Boost: Input.button([Input.key("Space")]) })
 * const Keys = Input.actions("Hud", { Help: Input.button([Input.key("KeyH")]) })
 *
 * class Car extends Node.Service<Car>()("Car", {
 *   make: Effect.gen(function*() {
 *     const boosts = yield* Node.state(3)
 *     yield* Node.connect(Input.pressed(Pad.Boost), () => boosts.update(n => Math.max(0, n - 1)))
 *     return { boosts: boosts.get }
 *   })
 * }) {}
 * class Track extends Node.Service<Track>()("Track", { make: Effect.asVoid(Player.each("Cars", Car)) }) {}
 * const Race = Node.simulation(Track, { input: [Pad] })
 *
 * class Hud extends Node.Service<Hud>()("Hud", {
 *   make: Effect.fn(function*(car: Node.Observed<typeof Car>) {
 *     const help = yield* Node.state(false)
 *     yield* Node.connect(Input.pressed(Keys.Help), () => help.update(open => !open))
 *     return { boosts: car.boosts, help: help.get, boost: Input.press(Pad.Boost) }
 *   })
 * }) {}
 *
 * export class Screen extends Node.Service<Screen>()("Screen", {
 *   make: Effect.gen(function*() {
 *     const match = yield* Session.add("Race", Race)
 *     yield* Seat.follow(Car, Hud, { in: match })
 *   })
 * }) {}
 * ```
 *
 * @category Seats
 * @since 1.0.0-alpha.3
 */
export const follow = <T extends Context.Service<any, any>, Self, Offered, Shape extends Offered, R>(
  type: T, view: Class<Self, Offered, Observed<T>, R, string, Shape>, options: { readonly in: Opened }
): Effect.Effect<void, never, Making | OnPage | Exclude<Playing<Self, R>, OnPage>> =>
  following(type.key, view as unknown as Kind, options.in["~arcadekit/Match"], true) as never

/** Branches that a node opens itself, each for one seat. Whose a branch is never changes. */
export interface Group<out Shape, Props> {
  /** Those that are there, in the order they were made. */
  readonly all: Effect.Effect<readonly Shape[]>
  /** Make a branch for a seat. */
  readonly spawn: (seat: Id, ...props: {} extends Props ? [props?: Props] : [props: Props]) => Effect.Effect<void>
  /** End all of them, or those that pass. */
  readonly free: (where?: (branch: Shape) => boolean) => Effect.Effect<void>
}

/**
 * Add a child that holds branches for seats of your choice, made when you choose, such as the menu of whoever paused. A
 * seat can have several, or none.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node, Seat } from "arcadekit"
 *
 * const Ui = Input.actions("Ui", {
 *   Pause: Input.button([Input.key("Escape"), Input.pad("Start")]), Back: Input.button([Input.key("Backspace")])
 * })
 *
 * class Menu extends Node.Service<Menu>()("Menu", {
 *   make: Effect.gen(function*() {
 *     yield* Input.capture("all")
 *     yield* Node.connect(Input.pressed(Ui.Back), () => Node.free)
 *   })
 * }) {}
 *
 * export class Pause extends Node.Service<Pause>()("Pause", {
 *   make: Effect.gen(function*() {
 *     const menus = yield* Seat.group("Menus", Menu)
 *     yield* Node.connect(Seat.anyone.pressed(Ui.Pause), ({ by }) => menus.spawn(by))
 *   })
 * }) {}
 * ```
 *
 * @category Seats
 * @since 1.0.0-alpha.3
 */
export const group = <Self, Offered, Shape extends Offered, Props, R>(
  name: string, type: Class<Self, Offered, Props, R, string, Shape>
): Effect.Effect<Group<Shape, Props>, never, Current | Making | OnPage | Branch<Self, R>> =>
  chosen(name, type as unknown as Kind) as never

/** What a node can do with a seat that it names: ask for its controls, and act for it. */
export interface Station extends Controls<OnPage, void> {
  /** Press a button for this seat, as its key does. */
  readonly press: (input: Pressable) => Effect.Effect<void, never, Current | OnPage>
  /** Send a `Message.player` for this seat to the matches of the page that accept it, as a click in a view does. */
  readonly tell: (message: Sent) => Effect.Effect<void, never, Current | OnPage>
  /** Which key does what for this seat. */
  readonly bindings: Effect.Effect<Bindings, never, Current | OnPage>
}

/**
 * The controls of one seat, for a node that is about several of them. What is in the branch of a seat uses `Input.read`,
 * `Input.pressed`, `Input.press` and `Input.bindings`, and {@link tell}.
 *
 * @category Seats
 * @since 1.0.0-alpha.3
 */
export const of = (seat: Id): Station => ({
  read: group => valuesOf(group, named(seat)) as never,
  pressed: action => didOf(action.id, named(seat)) as never,
  capture: what => captured(what, named(seat)) as never,
  press: input => acts(input, named(seat)) as never,
  tell: message => acts(message, named(seat)) as never,
  bindings: Effect.map(Current, node => {
    named(seat)(node)
    return seatBindings(node, seat)
  }) as never
})

/**
 * The controls of everybody at this machine at once. An axis is the strongest one, a button is down while anybody holds
 * it, and a press says whose it was.
 *
 * @category Seats
 * @since 1.0.0-alpha.3
 */
export const anyone: Controls<OnPage, Id> = {
  read: group => valuesOf(group, () => undefined) as never,
  pressed: action => Effect.andThen(Effect.map(Current, pageOf), Effect.map(didAny(action.id), it =>
    heardAs(it, ({ player }) => ({ by: Number(player) })))) as never,
  capture: what => captured(what, () => undefined) as never
}

/**
 * Send a `Message.player` for the seat whose branch this node is in, to the matches of the page that accept it. The next
 * tick hears it, unless a node of the page holds it back.
 *
 * A view does the same when it gives the message to `on`. What concerns only the page needs no message: a view can call a
 * method of its node.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Message, Node, Seat } from "arcadekit"
 *
 * class Play extends Message.player("Table.Play", { card: Schema.String }) {}
 *
 * // The page asks once more before a card is played.
 * export class Ask extends Node.Service<Ask>()("Ask", {
 *   make: Effect.gen(function*() {
 *     const picked = yield* Node.state<string | undefined>(undefined)
 *     return {
 *       picked: picked.get,
 *       pick: picked.set,
 *       sure: Effect.gen(function*() {
 *         const card = yield* picked.get
 *         if (card === undefined) return
 *         yield* picked.set(undefined)
 *         yield* Seat.tell(new Play({ card }))
 *       })
 *     }
 *   })
 * }) {}
 * ```
 *
 * @category Seats
 * @since 1.0.0-alpha.3
 */
export const tell = (message: Sent): Effect.Effect<void, never, Current | Owned | OnPage> => acts(message, own) as never
