import { capacity } from "../internal/runtime.js"
import { isFromPlayer } from "../internal/said.js"
import type { Any } from "../Message.js"
import type { Contract, Definition, Listing } from "./model.js"
import { showing } from "./session.js"

export type { OwnerOnly } from "../internal/node/fields.js"
export { owner, perViewer, type Viewer, visibleTo } from "./audience.js"
export * from "./model.js"
export { publisher, type PublisherOptions } from "./publisher.js"
export { receiver, type Receiver, type ReceiverOptions } from "./receiver.js"
export { watch, type Watched } from "./watch.js"

/**
 * List the contracts that a page may be shown nodes of. A contract says which data there is. The same node is at both ends
 * then, and only how it is implemented differs: in the room `Node.implement` gives it the rules, and on a page the node
 * that follows it decides what the player sees.
 *
 * Give the listing to `Room.open` as `shows`, and every machine in that room gets what its own players may know instead of
 * the game: each node that implements one of the contracts, with the fields of that. What else the rules offer stays in the
 * room. {@link owner} keeps a field from everybody but one player, and {@link visibleTo} hides a whole node.
 *
 * A page needs nothing else of the game, so this file can ship to a client that never holds the rules. That client opens
 * the match with {@link watch}. `accepts` is the other direction: each `Message.player` a member may send.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Node } from "arcadekit"
 * import { Replica } from "arcadekit/replication"
 * import { Room } from "arcadekit/server"
 *
 * // Both ends have the contract.
 * class Round extends Node.Contract<Round>()("Round", { score: Schema.Int }) {}
 * const Scoreboard = Replica.define({ name: "Scoreboard", version: 1, nodes: [Round] })
 *
 * // Only the room has the rules. The deck is on no contract, so it never leaves.
 * const RoundRules = Node.implement(Round, {
 *   make: Effect.gen(function*() {
 *     const score = yield* Node.state(0), deck = yield* Node.state([3, 1, 2])
 *     return { score: score.get, deck: deck.get }
 *   })
 * })
 * export const room = Room.open(Node.simulation(RoundRules), { name: "round", shows: Scoreboard })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function define<const Nodes extends readonly Contract[], const Id extends string = never>(
  listing: Listing<Nodes, Id>
): Definition<Nodes, Id> {
  if (!listing.name.trim() || listing.name.length > 256) throw new TypeError("Invalid replication name")
  capacity(listing.version)
  const other = (listing.accepts as readonly Any[] | undefined)?.find(message => !isFromPlayer(message))
  if (other) throw new TypeError(`${other.tag} is not a Message.player, and a member sends nothing else`)
  for (const [at, node] of listing.nodes.entries()) {
    if (!node.data) throw new TypeError(`${node.key} has no fields. Give Node.Contract a schema for each: Node.Contract<Self>()("Name", { count: Schema.Int })`)
    if (node.key.length > 256) throw new TypeError(`${node.key.slice(0, 20)}… is too long for the name of a contract that is sent`)
    if (listing.nodes.findIndex(({ key }) => key === node.key) !== at) throw new TypeError(`${listing.name} lists two contracts named ${node.key}`)
  }
  const view: Listing<Nodes, Id> = Object.freeze({ ...listing, nodes: Object.freeze([...listing.nodes]) as unknown as Nodes })
  return Object.freeze({ ...view, begin: (match: string, rate: number) => showing(view, match, rate) })
}
