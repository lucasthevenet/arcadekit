import type { Game, Shape } from "../internal/kernel/game.js"
import { capacity } from "../internal/runtime.js"
import type { Contract, Definition } from "./model.js"
import { projector, type SessionProjection } from "./session.js"

export * from "./model.js"
export { receiver, type Receiver, type ReceiverOptions } from "./receiver.js"
export { type Projector, type SessionProjection } from "./session.js"

/**
 * Declare what leaves the authority: a public view, the entities one member may see, and what only its owner may.
 * `input` declares the other direction: the choices a member may send. A peer needs nothing else of the game, so this
 * file can ship to a client that never holds the rules. That client opens it with `Session.replica`.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Node } from "arcadekit"
 * import { Replica } from "arcadekit/replication"
 *
 * class Round extends Node.Service<Round>()("Round", {
 *   make: Effect.gen(function*() {
 *     const score = yield* Node.state(0), deck = yield* Node.state([3, 1, 2])
 *     return { score: score.get, deck: deck.get }
 *   })
 * }) {}
 * const Game = Node.simulation(Round)
 *
 * const Scoreboard = Replica.define({ name: "Scoreboard", version: 1, shared: Schema.Int })
 * export const projection = Scoreboard.project(Game, { shared: commit => commit.read(round => round.score) })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function define<S, V = never, O = never, const Id extends string = never>(
  contract: Contract<S, V, O, Id>
): Definition<S, V, O, Id> {
  if (!contract.name.trim() || contract.name.length > 256) throw new TypeError("Invalid replication name")
  capacity(contract.version)
  const view = Object.freeze({ ...contract })
  return Object.freeze({
    ...view,
    project: <G extends Shape, R, X = never>(game: Game<G, R>, options: SessionProjection<G, X, S, V, O>) =>
      projector(game, view, options)
  })
}
