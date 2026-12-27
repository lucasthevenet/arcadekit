import { declaration, type Declaration, type Fields, type Named } from "./internal/protocol.js"
import { type Said, said, speaking } from "./internal/said.js"

export interface Any extends Named {
  /** Who sends it to a game. A message without one is what a game says itself. */
  readonly source?: "authority" | "player"
}

/** What `Message.authority` declares. */
export interface FromAuthority extends Any {
  readonly source: "authority"
}

/** What `Message.player` declares. */
export interface FromPlayer extends Any {
  readonly source: "player"
  readonly Type: Sent
}

/** A message that a player sends, made from its class. */
export interface Sent {
  readonly _tag: string
  readonly [said]: Said
}

/**
 * Declare something a game tells the page around it, its policies and its server. A node says it with `Node.announce`,
 * and the game lists it in `emits`. The class checks its fields when a message is made.
 *
 * Nodes of one game call each other's methods or connect to a `Node.signal`. What a player tells a game is a
 * {@link player} message, and what a key does is an `Input.button`.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { Message } from "arcadekit"
 *
 * class Scored extends Message.make("Scored", { points: Schema.Int }) {}
 *
 * export const goal = new Scored({ points: 3 })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function make<const T extends string, const F extends Fields = {}>(tag: T, fields: F = {} as F): Declaration<T, F> {
  return declaration(tag, fields)
}

/**
 * Declare a message only the session authority may send, such as the result of a policy. The game lists it in
 * `accepts`, and a node hears it with `Node.told`. It travels in the authority's frame, so it is recorded and replayed
 * and a replay never runs the policy.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function authority<const T extends string, const F extends Fields = {}>(tag: T, fields: F = {} as F) {
  return Object.assign(make<T, F>(tag, fields), { source: "authority" as const })
}

/**
 * Declare what a player tells a game with data, such as the card they play or the slot of an item. The game lists it in
 * `accepts`, and a node in the branch of the player hears it with `Node.told`. A referee uses `Player.anyone.told`.
 *
 * A view sends it from `on`, and a node of a page with `Seat.tell`. What a key can do is an `Input.button` instead.
 *
 * It travels in the frame of the player, like a press. So it is recorded, replayed and rolled back, and a host checks its
 * fields before the game hears it. The tag is its name on the wire and in recordings, and no action can have the same.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Message, Node, Player } from "arcadekit"
 * import { Browser } from "arcadekit/browser"
 *
 * class Play extends Message.player("Table.Play", { card: Schema.String }) {}
 *
 * class Hand extends Node.Service<Hand>()("Hand", {
 *   make: Effect.gen(function*() {
 *     const cards = yield* Node.state<readonly string[]>(["Fox", "Hare"])
 *     yield* Node.connect(Node.told(Play), ({ card }) => cards.update(all => all.filter(one => one !== card)))
 *     return { cards: cards.get }
 *   })
 * }) {}
 *
 * export const HandView = Browser.node(Hand, Effect.fn(function*(h, hand) {
 *   return h.ul((yield* hand.cards).map(card =>
 *     h.li(h.button.on("click", new Play({ card })).children(card))))
 * }))
 *
 * class Table extends Node.Service<Table>()("Table", { make: Player.each("Hands", Hand) }) {}
 *
 * export const Game = Node.simulation(Table, { accepts: [Play] })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function player<const T extends string, const F extends Fields = {}>(tag: T, fields: F = {} as F) {
  return Object.assign(speaking<T, F>(tag, fields), { source: "player" as const })
}
