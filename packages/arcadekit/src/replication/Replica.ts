import { capacity } from "../internal/runtime.js"
import { isFromPlayer } from "../internal/said.js"
import type { Any } from "../Message.js"
import type { Definition, Listed, Listing } from "./model.js"
import { showing } from "./session.js"

export * from "./model.js"
export { publisher, type PublisherOptions } from "./publisher.js"
export { receiver, type Receiver, type ReceiverOptions } from "./receiver.js"
export {
  type Answers, type Audience, type Fields, perViewer, type Sources, Sync, type SyncOptions, type Values, type Viewer
} from "./sync.js"
export { watch, type Watched } from "./watch.js"

/**
 * List the synchronizers that a page may be shown. Give the listing to `Room.open` as `shows`, and every machine in that room
 * gets what its own players may know instead of the game: what each listed {@link Sync} says that is for them, and nothing
 * else.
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
 * // Both ends have these.
 * class RoundSync extends Replica.Sync<RoundSync>()("RoundSync", { score: Schema.Int }) {}
 * const Scoreboard = Replica.define({ name: "Scoreboard", version: 1, nodes: [RoundSync] })
 *
 * // Only the room has the rules. No synchronizer says what is in the deck, so it never leaves.
 * class Round extends Node.Service<Round>()("Round", {
 *   make: Effect.gen(function*() {
 *     const score = yield* Node.state(0), deck = yield* Node.state([3, 1, 2])
 *     yield* RoundSync.add("Sync", { score: score.get })
 *     return { deck: deck.get }
 *   })
 * }) {}
 * export const room = Room.open(Node.simulation(Round), { name: "round", shows: Scoreboard })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function define<const Nodes extends readonly Listed[], const Id extends string = never>(
  listing: Listing<Nodes, Id>
): Definition<Nodes, Id> {
  if (!listing.name.trim() || listing.name.length > 256) throw new TypeError("Invalid replication name")
  capacity(listing.version)
  const other = (listing.accepts as readonly Any[] | undefined)?.find(message => !isFromPlayer(message))
  if (other) throw new TypeError(`${other.tag} is not a Message.player, and a member sends nothing else`)
  for (const [at, node] of listing.nodes.entries()) {
    if (!node.fields) throw new TypeError(`${node.key} is no synchronizer. Make one with Replica.Sync, and let ${node.key} add it`)
    if (node.key.length > 256) throw new TypeError(`${node.key.slice(0, 20)}… is too long for the name of a synchronizer`)
    if (listing.nodes.findIndex(({ key }) => key === node.key) !== at) throw new TypeError(`${listing.name} lists two synchronizers named ${node.key}`)
  }
  const view: Listing<Nodes, Id> = Object.freeze({ ...listing, nodes: Object.freeze([...listing.nodes]) as unknown as Nodes })
  return Object.freeze({ ...view, begin: (match: string, rate: number) => showing(view, match, rate) })
}
