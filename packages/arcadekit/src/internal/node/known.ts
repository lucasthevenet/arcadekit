/** Who may know a node or a value of it, as the node declares it. */
import type * as Effect from "effect/Effect"
import { type Live, pathOf } from "./tree.js"

/** What a player may not know. */
export interface Hidden {
  /** The cell of a value. Without one it is the node with all below it, and that it is there. */
  readonly cell?: number
  /** Gives the players who may know it. */
  readonly who: Effect.Effect<unknown, never, any>
}

/** Whatever keeps something from a player works only in a game that says so, because only that one has ids and draws from a secret. */
export function secretive(node: Live) {
  if (!node.tree.secret) {
    throw new TypeError(`${pathOf(node)} keeps something from a player. Say \`secrets: true\` in the Node.simulation of its game`)
  }
}

export function hide(node: Live, hidden: Hidden) {
  secretive(node)
  if (hidden.cell === undefined) {
    if (node.kind.box || !node.parent?.join) {
      throw new TypeError(`${pathOf(node)} is always there, so Known.only cannot hide it. Say it in the \`make\` of a class ` +
        "that Node.group, Player.each or Player.group holds, and outside of its boxes and modes")
    }
    if (node.hidden.some(({ cell }) => cell === undefined)) {
      throw new TypeError(`${pathOf(node)} says Known.only twice. Say it once, with Known.any for several kinds of players`)
    }
  }
  node.hidden.push(hidden)
}
