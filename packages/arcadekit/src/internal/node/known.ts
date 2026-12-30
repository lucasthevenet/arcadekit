/** Who may know a node or a value of it, as the node declares it. */
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import { unknown } from "../errors.js"
import { type Live, pathOf, type Tree } from "./tree.js"

/** What a player may not know. */
export interface Hidden {
  /** The cell of a value. Without one it is the node with all below it, and that it is there. */
  readonly cell?: number
  /** Gives the players who may know it. */
  readonly who: Effect.Effect<unknown, never, any>
}
/** Stands in a cell for a value that is hidden. */
export const unseen = Object.freeze({ "~arcadekit/Unseen": true })
/** No player may know it. */
export const nobody: Hidden["who"] = Effect.succeed([])

/** Whatever keeps something from a player works only in a game that says so, because only that one has ids and draws from a secret. */
export function secretive(node: Live) {
  if (!node.tree.secret) {
    throw new TypeError(`${pathOf(node)} keeps something from a player. Say \`secrets: true\` in the Node.simulation of its game`)
  }
}

/** What says that it gives every node of a class. With only a part of the game nobody can say that of those that hide. */
export const every = <A>({ part, hiding }: Tree, type: string, get: Effect.Effect<A>): Effect.Effect<A, typeof unknown> =>
  part ? Effect.suspend(() => hiding.has(type) ? Effect.fail(unknown) : get) : get
/** The same for one of them, which is that one also when others hide. */
export const some = <A>({ part, hiding }: Tree, type: string, get: Effect.Effect<Option.Option<A>>): Effect.Effect<Option.Option<A>, typeof unknown> =>
  part ? Effect.flatMap(get, found => Option.isNone(found) && hiding.has(type) ? Effect.fail(unknown) : Effect.succeed(found)) : get
/** Reads a cell that may be hidden. */
export const guarded = <A>(node: Live, at: number, get: Effect.Effect<A>): Effect.Effect<A, typeof unknown> =>
  node.tree.part ? Effect.suspend(() => node.cells[at] === unseen ? Effect.fail(unknown) : get) : get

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
  if (hidden.cell === undefined) node.tree.hiding.add(node.kind.key)
  node.hidden.push(hidden)
}
