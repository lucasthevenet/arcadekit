import type * as Scene from "../Scene.js"
import { capacity } from "../internal/runtime.js"
import { simulation } from "../internal/kernel/contract.js"
import type { Contract, Definition, Received } from "./model.js"
import { Shows } from "./peer.js"
import { projector, type SessionProjection } from "./session.js"

export * from "./model.js"
export { receiver, type Receiver, type ReceiverOptions } from "./receiver.js"
export { type Projector, type SessionProjection } from "./session.js"

/**
 * Declare what leaves the authority: a public view, the entities one member may see, and what only its owner may.
 * `input` declares the other direction: the choices a member may send. A peer needs nothing else of the game, so this
 * file can ship to a client that never holds the rules.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { Scene } from "arcadekit"
 * import { Replica } from "arcadekit/replication"
 *
 * const Round = Scene.simulation({ name: "Round", model: Schema.Struct({ score: Schema.Int, deck: Schema.Array(Schema.Int) }) })
 * const RoundLogic = Round.logic({ init: () => ({ score: 0, deck: [3, 1, 2] }) })
 *
 * const Scoreboard = Replica.define({ name: "Scoreboard", version: 1, shared: Schema.Int })
 * export const projection = Scoreboard.project(RoundLogic, { shared: commit => commit.model.score })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function define<S, V = never, O = never>(contract: Contract<S, V, O>): Definition<S, V, O> {
  if (!contract.name.trim() || contract.name.length > 256) throw new TypeError("Invalid replication name")
  capacity(contract.version)
  const view = Object.freeze({ ...contract })
  /** Built once and kept, because a view and a replicated child have to name the very same scene. */
  let shown: Received<S, V, O> | undefined
  return Object.freeze({
    ...view,
    project: ((logic: Scene.AnyLogic, options: SessionProjection<unknown, never, S, V, O>) =>
      projector(logic, view, options)) as unknown as Definition<S, V, O>["project"],
    get scene() {
      // A node nothing here runs: its model is the newest view, and the link is what puts it there. What it lists in
      // `input` is what this machine sends the authority.
      const logic = simulation({
        name: contract.name, ...(contract.input && { input: contract.input }), shares: ({ model }) => model
      }).logic({})
      return shown ??= Object.freeze({ ...logic, [Shows]: view }) as unknown as Received<S, V, O>
    }
  })
}
