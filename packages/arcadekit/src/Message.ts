import { declaration, type Declaration, type Fields, type Named } from "./internal/protocol.js"

export interface Any extends Named {
  readonly source?: "engine" | "authority"
}

/**
 * Declare something a game tells the page around it, its policies and its server. A node says it with `Node.announce`,
 * and the game lists it in `emits`. The class checks its fields when a message is made.
 *
 * Nodes of one game call each other's methods or connect to a `Node.signal`. What a player does is not a message
 * either. Declare it with `Input.button` or `Input.choice`.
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
