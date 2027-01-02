import type { Game, Shape } from "../internal/kernel/game.js"
import { capacity } from "../internal/runtime.js"
import { isFromPlayer } from "../internal/said.js"
import type { Any } from "../Message.js"
import type { Implementation } from "./implement.js"
import type { Contract, Definition, Listing, ProjectOptions } from "./model.js"
import { projector } from "./session.js"

export { implement, type Implementation, perViewer, type Seen, type Viewer } from "./implement.js"
export * from "./model.js"
export { receiver, type Receiver, type ReceiverOptions } from "./receiver.js"
export { type Projector } from "./session.js"
export { watch, type Watched } from "./watch.js"

/**
 * List the contracts that a page may be shown nodes of. A contract says which data there is, and {@link implement} says on
 * the server what each viewer gets of it. `accepts` is the other direction: each `Message.player` a member may send.
 *
 * A page needs nothing else of the game, so this file can ship to a client that never holds the rules. That client opens
 * the match with {@link watch}, and follows the contracts with `Node.follow` as it would in a match of its own.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Node } from "arcadekit"
 * import { Replica } from "arcadekit/replication"
 *
 * class Score extends Node.Contract<Score>()("Score", { points: Schema.Int }) {}
 * const Scoreboard = Replica.define({ name: "Scoreboard", version: 1, nodes: [Score] })
 *
 * class Round extends Node.Service<Round>()("Round", {
 *   make: Effect.gen(function*() {
 *     const score = yield* Node.state(0), deck = yield* Node.state([3, 1, 2])
 *     return { score: score.get, deck: deck.get }
 *   })
 * }) {}
 * const Game = Node.simulation(Round)
 *
 * export const shown = Scoreboard.project(Game, [
 *   Replica.implement(Score, Round, round => ({ points: round.score }))
 * ])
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
  const view = Object.freeze({ ...listing, nodes: Object.freeze([...listing.nodes]) as unknown as Nodes })
  return Object.freeze({
    ...view,
    project: <G extends Shape, R>(game: Game<G, R>, shown: readonly Implementation[], options: ProjectOptions = {}) =>
      projector(game, view, shown, options)
  }) as Definition<Nodes, Id>
}
