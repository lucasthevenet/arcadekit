import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import type { Controls } from "./input/controls.js"
import type { FromPlayer, Sent } from "./Message.js"
import { kept, picked } from "./internal/node/branches.js"
import { type Heard, heardAs, signalOf } from "./internal/node/cell.js"
import { captured, didAny, didOf, pressed, pressedAny, telling, valuesOf } from "./internal/node/controls.js"
import { Current, type Kind, Me as Owner, rest } from "./internal/node/tree.js"
import type { Unknown } from "./Known.js"
import type {
  Accepts, Class, Connects, Deferred, Either, Hides, Hiding, InMatch, InTick, Later, Making, Open, Owned, Wiring
} from "./Node.js"

/**
 * Who somebody is in one match. It is theirs across reconnects. A room gives each newcomer an id that nobody had before
 * them in that match.
 */
export const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)).pipe(
  Schema.brand("arcadekit/Player/Id")
)
export type Id = typeof Id.Type

/** A station on one machine. Seat n of a session on this machine alone plays slot n. */
export const Seat = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
export type Seat = typeof Seat.Type

/** What never changes about a player while they are in a match. */
export interface Info {
  readonly id: Id
  /** The lowest place that was free when they joined, from 0: a lane, a side, a colour. Whoever else leaves, it stays. */
  readonly slot: number
}

/** Asks for the branch of a player, as `Player.each` makes them. */
export interface Me {
  readonly "~arcadekit/Node": "Player.each"
}

/**
 * The player this branch belongs to. `make` may ask as well as a handler, because the answer never changes: it is saved
 * with the branch.
 *
 * @category Players
 * @since 1.0.0-alpha.3
 */
export const Me: Context.Service<Me, Info> = Owner as never

/**
 * Whether a person is at the controls of the player of this branch. It is false while their link is down.
 *
 * @category Players
 * @since 1.0.0-alpha.3
 */
export const here: Effect.Effect<boolean, never, Current | Me | InMatch | InTick> = Effect.flatMap(Current, node =>
  Effect.map(Me, ({ id }) => rest(node).players.some(player => player.id === id && player.here)))

/**
 * Everybody in the match by slot, and whether a person is at their controls. `here` is false while the link of a player
 * is down. It is part of what enters a tick, so every machine and every replay sees it change at the same moment.
 *
 * It is for a node that is about all of them, such as a referee. A node for each player belongs into {@link each}.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Player } from "arcadekit"
 *
 * export class Referee extends Node.Service<Referee>()("Referee", {
 *   make: Effect.gen(function*() {
 *     const waiting = yield* Node.state(0)
 *     yield* Node.process(Effect.flatMap(Player.all, all => waiting.set(all.filter(player => !player.here).length)))
 *     return { waiting: waiting.get }
 *   })
 * }) {}
 * ```
 *
 * @category Players
 * @since 1.0.0-alpha.3
 */
export const all: Effect.Effect<readonly (Info & { readonly here: boolean })[], never, Current | InMatch | InTick> =
  Effect.map(Current, node => rest(node).players as readonly (Info & { readonly here: boolean })[])

const told = (name: string): Effect.Effect<Heard<Info>, never, Current | InMatch> =>
  Effect.map(Current, node => signalOf<Info>(node.tree.channel(name)))

/**
 * Somebody is in the match from now on, and has their branches. Everyone who is there at the start joins on the first tick.
 *
 * @category Players
 * @since 1.0.0-alpha.3
 */
export const joined: Effect.Effect<Heard<Info>, never, Current | InMatch> = told("joined")

/**
 * Somebody has left for good. Their branches are still there for whoever hears this, and end right after.
 *
 * @category Players
 * @since 1.0.0-alpha.3
 */
export const left: Effect.Effect<Heard<Info>, never, Current | InMatch> = told("left")

/** What a branch still asks for, below something that gives it an owner. */
type Branch<Self, R> = Exclude<Open<Self, R>, Either<Owned | Me>>
/** A class whose props are all optional, for a call that gives none. */
type Propless<Props> = {} extends Props ? unknown : { readonly "~arcadekit/Missing": "This class needs `props`" }

/** The branches that {@link each} keeps. */
export interface Branches<out Shape> {
  /** Those that are there, by slot. */
  readonly all: Effect.Effect<readonly Shape[]>
  /** What one player has. Nothing, if the branch has ended or they are not in the match. */
  readonly of: (player: Id) => Effect.Effect<Option.Option<Shape>>
  /**
   * End what a player has, if it is still there, and make it anew, such as a tank for the next round. For somebody who is
   * not in the match it does nothing.
   */
  readonly renew: (player: Id) => Effect.Effect<void>
}

/** The branches of a class with `Known.only`. A page may know only some of them. */
export interface HiddenBranches<out Shape> extends Omit<Branches<Shape>, "all" | "of"> {
  /** Those that this machine knows of, by slot. On the server that is all of them. */
  readonly known: Effect.Effect<readonly Shape[]>
  /** All of them, which a page cannot say. */
  readonly all: Effect.Effect<readonly Shape[], Unknown>
  /** What one player has. A page cannot say that they have nothing. */
  readonly of: (player: Id) => Effect.Effect<Option.Option<Shape>, Unknown>
}

export interface EachOptions<in Shape, R = never> {
  /**
   * Connects to the signals of a branch, as the last argument of `Node.group` does. It runs again after a rollback, so it
   * cannot read or change the rest of the game.
   */
  readonly wire?: (branch: Shape, player: Info) => Effect.Effect<void, never, R> & Connects<R>
}

/** Gives each branch its props. */
interface PropsOf<Props, R> {
  readonly props: (player: Info) => NoInfer<Props> | Effect.Effect<NoInfer<Props>, never, R>
}
type Keeping = Current | Making | Wiring | Later<InMatch>

/**
 * Keep one branch for each player of the match. It is made when the player joins and ends when the player leaves. A node
 * that is added in the middle of a match gives a branch to everybody who is there, on the next tick.
 *
 * The branch belongs to its player. Every node in it finds out who that is with {@link Me}, and reads their controls with
 * `Input.read`, `Input.pressed` and `Input.capture`, so no id is passed from node to node.
 *
 * `props` runs once for each branch, as a handler, so it may look at the match. What it gives is saved with the branch. A
 * branch that frees itself stays away until `renew`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node, Player } from "arcadekit"
 *
 * const Pad = Input.actions("Pad", { Move: Input.axis() })
 *
 * class Boat extends Node.Service<Boat>()("Boat", {
 *   make: Effect.gen(function*() {
 *     const { slot } = yield* Player.Me
 *     const x = yield* Node.state(slot * 20)
 *     yield* Node.process(Effect.gen(function*() {
 *       const { Move } = yield* Input.read(Pad), dt = yield* Node.delta
 *       yield* x.update(x => x + 60 * Move * dt)
 *     }))
 *     return { slot, x: x.get }
 *   })
 * }) {}
 *
 * export class Race extends Node.Service<Race>()("Race", {
 *   make: Effect.gen(function*() {
 *     const boats = yield* Player.each("Boats", Boat)
 *     return { boats: boats.all }
 *   })
 * }) {}
 * ```
 *
 * @category Players
 * @since 1.0.0-alpha.3
 */
export function each<Self, Offered, Shape extends Offered, Props, R, R1 = never, R2 = never>(
  name: string, type: Class<Self, Offered, Props, R, string, Shape> & Hiding<R>, options: PropsOf<Props, R1> & EachOptions<Shape, R2>
): Effect.Effect<HiddenBranches<Shape>, never, Keeping | R2 | Deferred<R1> | Exclude<Branch<Self, R>, Hides>>
export function each<Self, Offered, Shape extends Offered, Props, R, R2 = never>(
  name: string, type: Class<Self, Offered, Props, R, string, Shape> & Hiding<R> & Propless<Props>, options?: EachOptions<Shape, R2>
): Effect.Effect<HiddenBranches<Shape>, never, Keeping | R2 | Exclude<Branch<Self, R>, Hides>>
export function each<Self, Offered, Shape extends Offered, Props, R, R1 = never, R2 = never>(
  name: string, type: Class<Self, Offered, Props, R, string, Shape>, options: PropsOf<Props, R1> & EachOptions<Shape, R2>
): Effect.Effect<Branches<Shape>, never, Keeping | R2 | Deferred<R1> | Branch<Self, R>>
export function each<Self, Offered, Shape extends Offered, Props, R, R2 = never>(
  name: string, type: Class<Self, Offered, Props, R, string, Shape> & Propless<Props>, options?: EachOptions<Shape, R2>
): Effect.Effect<Branches<Shape>, never, Keeping | R2 | Branch<Self, R>>
export function each(
  name: string, type: unknown, options: { readonly props?: unknown; readonly wire?: unknown } = {}
): Effect.Effect<any, never, any> {
  return kept(name, type as Kind, options.props as never, options.wire as never) as never
}

/** Branches that a node opens itself, each for one player. Whose a branch is never changes. */
export interface Group<out Shape, Props> {
  /** Those that are there, in the order they were made. */
  readonly all: Effect.Effect<readonly Shape[]>
  /** Make a branch for a player. For somebody who is not in the match any more it does nothing. */
  readonly spawn: (player: Id, ...props: {} extends Props ? [props?: Props] : [props: Props]) => Effect.Effect<void>
  /** End all of them, or those that pass. */
  readonly free: (where?: (branch: Shape) => boolean) => Effect.Effect<void>
}

/** Such branches of a class with `Known.only`. A page may know only some of them. */
export interface HiddenGroup<out Shape, Props> extends Omit<Group<Shape, Props>, "all"> {
  /** Those that this machine knows of, in the order they were made. On the server that is all of them. */
  readonly known: Effect.Effect<readonly Shape[]>
  /** All of them, which a page cannot say. */
  readonly all: Effect.Effect<readonly Shape[], Unknown>
}

/**
 * Add a child that holds branches for players of your choice, made when you choose, such as the menu of whoever paused.
 * They end when their player leaves. A player can have several, or none. For one for everybody, use {@link each}.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node, Player } from "arcadekit"
 *
 * const Pad = Input.actions("Pad", { Pause: Input.button() })
 *
 * class Menu extends Node.Service<Menu>()("Menu", {
 *   make: Effect.gen(function*() {
 *     yield* Input.capture("all")
 *     yield* Node.connect(Input.pressed(Pad.Pause), () => Node.free)
 *   })
 * }) {}
 *
 * export class Match extends Node.Service<Match>()("Match", {
 *   make: Effect.gen(function*() {
 *     const menus = yield* Player.group("Menus", Menu)
 *     yield* Node.connect(Player.anyone.pressed(Pad.Pause), ({ by }) => menus.spawn(by))
 *   })
 * }) {}
 * ```
 *
 * @category Players
 * @since 1.0.0-alpha.3
 */
export const group: {
  <Self, Offered, Shape extends Offered, Props, R>(
    name: string, type: Class<Self, Offered, Props, R, string, Shape> & Hiding<R>
  ): Effect.Effect<HiddenGroup<Shape, Props>, never, Current | Making | Later<InMatch> | Exclude<Branch<Self, R>, Hides>>
  <Self, Offered, Shape extends Offered, Props, R>(
    name: string, type: Class<Self, Offered, Props, R, string, Shape>
  ): Effect.Effect<Group<Shape, Props>, never, Current | Making | Later<InMatch> | Branch<Self, R>>
} = (name: string, type: unknown) => picked(name, type as Kind) as never

/** What a node can ask of a player that it names, or of everybody: their controls, and what they tell the game. */
export interface Said<By> extends Controls<InMatch, By> {
  /** They send this `Message.player`. In the branch of a player `Node.told` hears those of its owner. */
  readonly told: <const T extends string, A extends { readonly _tag: T }>(
    message: FromPlayer & { readonly tag: T; readonly Type: A }
  ) => Effect.Effect<Heard<[By] extends [void] ? A : { readonly by: By; readonly data: A }>, never, Current | InMatch | Accepts<T>>
}

/**
 * The controls and the messages of one player, for a node that is about several of them, such as the referee of a fight.
 * What is in the branch of a player uses `Input.read`, `Input.pressed` and `Node.told`.
 *
 * @category Players
 * @since 1.0.0-alpha.3
 */
export const of = (player: Id): Said<void> => ({
  read: group => valuesOf(group, () => player) as never,
  pressed: action => pressed(action, () => player) as never,
  told: message => didOf(message.tag, () => player) as never,
  capture: what => captured(what, () => player) as never
})

/**
 * The controls and the messages of everybody at once. An axis is the strongest one, a button is down while anybody holds
 * it, and a press or a message says whose it was.
 *
 * @category Players
 * @since 1.0.0-alpha.3
 */
export const anyone: Said<Id> = {
  read: group => valuesOf(group, () => undefined) as never,
  pressed: action => pressedAny(action, player => player) as never,
  told: message => Effect.map(didAny(message.tag), it => heardAs(it, ({ player, data }) => ({ by: player, data }))) as never,
  capture: what => captured(what, () => undefined) as never
}

type EachAccepts<T extends string> = T extends string ? Accepts<T> : never

/**
 * Let the game send the messages of the player whose branch this node is in, for as long as the node lives. That is a bot
 * for a game of cards or turns. `Input.drive` works the axes and the buttons.
 *
 * `think` runs at the start of each tick, on what the last tick left. The list it gives takes the place of everything the
 * player tells the game in that tick. With an empty list the player says nothing, and with `undefined` it is up to them.
 *
 * Every machine runs the bot, so nothing is sent for it, and a replay plays it again. When two bots speak for one player,
 * the one that joined last does.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Message, Node, Player } from "arcadekit"
 *
 * class Play extends Message.player("Table.Play", { card: Schema.String }) {}
 *
 * class Hand extends Node.Contract<Hand, { readonly cards: Effect.Effect<readonly string[]> }>()("Hand") {}
 *
 * // It plays the first card while nobody is there.
 * class Bot extends Node.Service<Bot>()("Bot", {
 *   make: Player.drive(Effect.gen(function*() {
 *     if (yield* Player.here) return undefined
 *     const [card] = yield* (yield* Hand).cards
 *     return card === undefined ? [] : [new Play({ card })]
 *   }))
 * }) {}
 *
 * const HandScene = Node.implement(Hand, {
 *   make: Effect.gen(function*() {
 *     const cards = yield* Node.state<readonly string[]>(["Fox", "Hare"])
 *     yield* Bot.add("Bot")
 *     yield* Node.connect(Node.told(Play), ({ card }) => cards.update(all => all.filter(one => one !== card)))
 *     return { cards: cards.get }
 *   })
 * })
 *
 * class Table extends Node.Service<Table>()("Table", { make: Player.each("Hands", HandScene) }) {}
 *
 * export const Game = Node.simulation(Table, { accepts: [Play] })
 * ```
 *
 * @category Players
 * @since 1.0.0-alpha.3
 */
export const drive = <M extends Sent, R>(
  think: Effect.Effect<readonly M[] | undefined, never, R>
): Effect.Effect<void, never, Current | Making | Owned | Later<InMatch> | Deferred<EachAccepts<M["_tag"]> | R>> => telling(think) as never
