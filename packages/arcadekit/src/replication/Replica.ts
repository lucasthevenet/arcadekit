import type * as Scene from "../Scene.js"
import { capacity } from "../internal/runtime.js"
import { simulation } from "../internal/kernel/contract.js"
import type { Command, Contract, Definition, Received } from "./model.js"
import { Shows } from "./peer.js"
import { projector, type SessionProjection } from "./session.js"

export * from "./model.js"
export { receiver, type Receiver, type ReceiverOptions } from "./receiver.js"
export { type Projector, type SessionProjection } from "./session.js"

/**
 * Declare what leaves the authority: a public view, the entities one member may see, and what only its owner may.
 * A peer needs nothing else of the game, so this file can ship to a client that never holds the rules.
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
export function define<S, V = never, O = never, const M extends readonly Command[] = readonly []>(
  contract: Contract<S, V, O> & { readonly messages?: M }
): Definition<S, V, O, M> {
  if (!contract.name.trim() || contract.name.length > 256) throw new TypeError("Invalid replication name")
  capacity(contract.version)
  if (contract.messages?.some(message => message.source !== "player")) throw new TypeError("Expected player messages")
  const view = Object.freeze({ ...contract, ...(contract.messages && { messages: Object.freeze([...contract.messages]) }) })
  /** Built once and kept, because a view and a replicated child have to name the very same scene. */
  let shown: Received<S, V, O, M> | undefined
  return Object.freeze({
    ...view,
    project: ((logic: Scene.AnyLogic, options: SessionProjection<unknown, never, S, V, O>) =>
      projector(logic, view, options)) as unknown as Definition<S, V, O>["project"],
    get scene() {
      // A node nothing here runs: its model is the newest view, and the link is what puts it there. It names the
      // messages its views may raise, and its handlers never run, because the authority's scenes answer them.
      const contracted = simulation({
        name: contract.name, messages: [...view.messages ?? []], shares: ({ model }) => model
      }) as unknown as { readonly logic: (program: {}) => Scene.AnyLogic }
      const logic = contracted.logic({
        update: Object.fromEntries((view.messages ?? []).map(({ tag }) => [tag, ($: unknown) => $]))
      })
      return shown ??= Object.freeze({ ...logic, [Shows]: view }) as unknown as Received<S, V, O, M>
    }
  })
}
