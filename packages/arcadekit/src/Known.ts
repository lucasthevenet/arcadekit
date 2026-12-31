/**
 * Say who may know something of a game, and what a rule does where it is not known.
 *
 * The server holds all of a game and has the last word. The page of a player holds the part that this player may know, and
 * runs the same rules on that. A game that hides nothing says nothing of this. One that does says two things.
 *
 * **Who may know it**, where it is made. {@link only} is the usual way. It hides a node, all below it, and that it is
 * there. `Node.state`, `Node.timer` and `Node.announce` take `known` for one thing that fewer players may know than its node.
 *
 * **What a rule does where it is not known.** Reading what `known` hides can fail with {@link Unknown}, and a rule compiles
 * once it says what happens then: {@link wait} for the server, do something else with `Effect.catchTag("Unknown", …)`, or
 * leave the rule to the {@link server}. {@link reveal} tells a part of what is hidden, such as how many cards a hand has.
 *
 * The game says `authority: "server"` in `Node.simulation`.
 *
 * A page on one machine runs all of the game, and what it draws in the branch of a seat is only what the player of that seat
 * may know. Whatever is drawn outside of the branches shows what all who sit there may know. `Story.twins` tests that a
 * game gives nothing away.
 *
 * In a room a page gets only what its players may know, and it runs ahead of the room on that. What its player does shows at
 * once. A rule that asks for what is not known here does nothing at all here, and what the room made of it comes later. So
 * does a rule that draws a random number. Say `shares` in `Node.simulation` to let a page know how others steer.
 *
 * @example
 * ```ts
 * import { Effect, Random } from "effect"
 * import { Input, Known, Node, Player } from "arcadekit"
 *
 * const Moves = Input.actions("Moves", { Draw: Input.button(), Show: Input.button() })
 *
 * class Hand extends Node.Service<Hand>()("Hand", {
 *   make: Effect.gen(function*() {
 *     const open = yield* Node.state(false)
 *     const cards = yield* Node.state([] as readonly number[], {
 *       known: Effect.flatMap(open.get, open => open ? Known.everybody : Known.owner)
 *     })
 *     // Everybody sees how many there are.
 *     const count = yield* Known.reveal(Effect.map(cards.get, cards => cards.length))
 *     yield* Node.connect(Input.pressed(Moves.Draw), () => Known.wait(Effect.gen(function*() {
 *       const card = yield* Random.nextIntBetween(1, 13)
 *       yield* cards.update(cards => [...cards, card])
 *     })))
 *     yield* Node.connect(Input.pressed(Moves.Show), () => open.set(true))
 *     return { cards: cards.get, count }
 *   })
 * }) {}
 *
 * class Table extends Node.Service<Table>()("Table", {
 *   make: Effect.map(Player.each("Hands", Hand), hands => ({ hands: hands.all }))
 * }) {}
 *
 * export const Game = Node.simulation(Table, { input: [Moves], authority: "server" })
 * ```
 */
import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type * as Schema from "effect/Schema"
import { jsonOf } from "./internal/json.js"
import { cellOf } from "./internal/node/cell.js"
import { own } from "./internal/node/controls.js"
import { hide, quickly, secretive } from "./internal/node/known.js"
import { contextOf, Current, type Live, Making, wholly, within } from "./internal/node/tree.js"
import type { Deferred, Hides, InMatch, InTick, OnServer, Owned, ServerAuthority } from "./Node.js"
import * as Player from "./Player.js"

/** This machine may not know what was asked. Only the page of a player ever meets it, and never the server. */
export interface Unknown {
  readonly _tag: "Unknown"
}

/** Those who may know something. Whoever is not in the match does not count. */
export type Players = "everybody" | Iterable<Player.Id>
/**
 * Says who may know something. The server asks it after every tick, as a handler of the node, so it can depend on the
 * game: `Effect.flatMap(open.get, open => open ? Known.everybody : Known.owner)`.
 */
export type Who<R = never> = Effect.Effect<Players, never, R>

/** All players, and whoever only watches. */
export const everybody: Who = Effect.succeed("everybody")

/** No player. Only the server knows it. */
export const nobody: Who = Effect.succeed([])

const owning = (node: Live, context: Context.Context<never>): Players => {
  const player = own(node, context)
  // All of a game for one player is theirs.
  return player === undefined ? "everybody" : [player as Player.Id]
}
/** The player whose branch this is. */
export const owner: Who<Current | Owned> = quickly(
  Effect.contextWith((context: Context.Context<never>) => Effect.map(Current, node => owning(node, context))), node => owning(node, contextOf(node))
) as never

/** The players that pass, such as those of a team: `Known.those(player => player.slot % 2 === team)`. */
export const those = (test: (player: Player.Info) => boolean): Who<Current | InMatch | InTick> =>
  Effect.map(Player.all, all => all.filter(test).map(({ id }) => id))

/** Everybody whom one of these names. */
export const any = <const W extends readonly Who<any>[]>(...all: W): Who<Effect.Services<W[number]>> =>
  Effect.map(Effect.all(all) as unknown as Effect.Effect<readonly Players[]>, all =>
    all.includes("everybody") ? "everybody" : new Set(all.flatMap(players => [...players as Iterable<Player.Id>])))

/**
 * Only these players know of this node, with all below it. For the others it is as if it were not there. Say it once, in
 * `make`. The state, the signals and the groups of the node stay as they are.
 *
 * Whether such a node is there is hidden too, so only `Node.group`, `Player.each` and `Player.group` can hold it.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Known, Node, Node2D } from "arcadekit"
 * import { Sight2D } from "arcadekit/spatial"
 *
 * export class Monster extends Node.Service<Monster>()("Monster", {
 *   make: Effect.fn(function*(home: { readonly x: number; readonly y: number }) {
 *     yield* Known.only(Sight2D.near)
 *     const at = yield* Node2D.place(home), health = yield* Node.state(30)
 *     return { at: at.get, health: health.get }
 *   })
 * }) {}
 * ```
 *
 * @category Who may know it
 * @since 1.0.0-alpha.3
 */
export const only = <R>(who: Who<R>): Effect.Effect<void, never, Making | Hides | ServerAuthority | Deferred<R>> =>
  Effect.map(Making, node => hide(node, { who })) as never

/**
 * Do this where all that it reads is known. A page that lacks something takes back what the rule did so far, and shows the
 * result once the server has sent it.
 *
 * @category Where it is not known
 * @since 1.0.0-alpha.3
 */
export const wait = <A, R>(rule: Effect.Effect<A, Unknown, R>): Effect.Effect<void, never, R> =>
  Effect.flatMap(Effect.serviceOption(Current), node => Effect.asVoid(Option.isSome(node) ? wholly(node.value, rule) : rule)) as never

/** What a rule asks for, with the services of the program set apart. What the tree has is there on a page too. */
type Apart<R> = R extends Current | Making ? R
  : [Extract<keyof R, `~arcadekit/Node${string}`>] extends [never] ? OnServer<R> : R

/**
 * Leave this to the server. A page never runs it, so it may ask for services that no page has, such as a loot table. A
 * page that joins a room compiles without them.
 *
 * @example
 * ```ts
 * import { Context, Effect, Random } from "effect"
 * import { Known, Node } from "arcadekit"
 *
 * class Loot extends Context.Service<Loot, { readonly roll: (luck: number) => string }>()("Loot") {}
 *
 * export class Chest extends Node.Service<Chest>()("Chest", {
 *   make: Effect.gen(function*() {
 *     const item = yield* Node.state("")
 *     const open = Known.server(Effect.gen(function*() {
 *       yield* item.set((yield* Loot).roll(yield* Random.next))
 *     }))
 *     yield* Node.after("2 seconds", open)
 *     return { item: item.get }
 *   })
 * }) {}
 * ```
 *
 * @category Where it is not known
 * @since 1.0.0-alpha.3
 */
export const server = <A, R>(rule: Effect.Effect<A, Unknown, R>): Effect.Effect<void, never, Current | ServerAuthority | Apart<R>> =>
  Effect.flatMap(Current, node => {
    secretive(node)
    return node.tree.told ? Effect.void : Effect.asVoid(rule)
  }) as never

/**
 * Work something out from what is hidden, and tell it to everybody who knows this node, such as how many cards a hand has.
 * This is the one place where something hidden becomes public, so `value` says all that gets out.
 *
 * It is worked out when the node is there and again at the end of every tick, so within a tick it says what the last one
 * left. It only reads. What nodes reveal is worked out in the order of the tree, a node before those below it.
 *
 * @category Where it is not known
 * @since 1.0.0-alpha.3
 */
export const reveal = <A, R>(
  value: Effect.Effect<A, Unknown, R>, options: { readonly schema?: Schema.ConstraintCodec<NoInfer<A>, unknown> } = {}
): Effect.Effect<Effect.Effect<A>, never, Making | Deferred<R>> => Effect.flatMap(Making, node => {
  const { tree } = node, cell = cellOf<A | null>(node, null, options.schema && jsonOf(options.schema))
  const work = Effect.flatMap(tree.asking(value as Effect.Effect<A>), cell.set)
  node.reveals.push(work)
  // A node that is made again gets back what was saved, and the rest of the game has moved on by then. One that a page
  // thinks will come has to have all of it, or else it comes with the room.
  return Effect.as(tree.restoring ? Effect.void : tree.later(() => Effect.asVoid(within(node, () => work, true))), cell.get as Effect.Effect<A>)
}) as never
