/** Who may know a node or a value of it, as the node declares it. */
import * as Context from "effect/Context"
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
export const nobody: Effect.Effect<readonly []> = Effect.succeed([])

const quick = new WeakMap<Hidden["who"], (node: Live) => unknown>()
/** Let a `who` that asks the game nothing be answered without an Effect. Every hidden node of the game says who may know it in each tick. */
export function quickly<W extends Hidden["who"]>(who: W, answer: (node: Live) => unknown): W {
  quick.set(who, answer)
  return who
}
/** How this `who` is answered without an Effect, for a tree that stands at a commit. */
export const quickOf = (who: Hidden["who"]) => quick.get(who)

/** Whatever keeps something from a player works only with `authority: "server"`, because only such a game has ids and draws from a secret. Its trees are given `hides`. */
export function secretive(node: Live) {
  if (!node.tree.hides) {
    throw new TypeError(`${pathOf(node)} keeps something from a player. Say \`authority: "server"\` in the Node.simulation of its game`)
  }
}

/**
 * Whether there can be nodes of a class that a part of the game lacks. Of a class that it never had a node of nobody can say
 * whether it hides. Whoever looks is shown that there are none, and a rule that runs ahead waits for the room. Both are the
 * same in a match without any, so they give nothing away. When such a node is held back, `get` says so.
 */
const mayHide = (tree: Tree, type: string) => tree.hides?.get(type) ?? (tree.predicting && !tree.short(type))
/** What says that it gives every node of a class. With only a part of the game nobody can say that of those that hide. */
export const every = <A>(tree: Tree, type: string, get: Effect.Effect<A>): Effect.Effect<A, typeof unknown> =>
  tree.part ? Effect.suspend(() => mayHide(tree, type) ? Effect.fail(unknown) : get) : get
/** The same for one of them, which is that one also when others hide. */
export const some = <A>(tree: Tree, type: string, get: Effect.Effect<Option.Option<A>>): Effect.Effect<Option.Option<A>, typeof unknown> =>
  tree.part ? Effect.flatMap(get, found => Option.isNone(found) && mayHide(tree, type) ? Effect.fail(unknown) : Effect.succeed(found)) : get
/** The same for the first of several. While some are held back, it can be another one than the first that is here. */
export const first = <A>(tree: Tree, type: string, get: Effect.Effect<Option.Option<A>>): Effect.Effect<Option.Option<A>, typeof unknown> =>
  tree.part ? Effect.suspend(() => tree.hides?.get(type) && tree.short(type) ? Effect.fail(unknown) : some(tree, type, get)) : get
/** Reads a cell that may be hidden. Whoever looks can still see it as it was hidden, when what it holds now is late. */
export const guarded = <A>(node: Live, at: number, get: Effect.Effect<A>): Effect.Effect<A, typeof unknown> => {
  const { tree } = node
  return tree.part ? Effect.suspend(() => {
    const now = node.cells[at]
    return (tree.exact ? now : tree.whole(now)) === unseen ? Effect.fail(unknown) : get
  }) : get
}

/** The options for what no player may know. In a game that cannot keep anything from a player there are none. */
export const withheld = (node: Live): { readonly known: typeof nobody } | undefined => node.tree.hides && { known: nobody }
/** Whether some of a tree can be from an earlier tick than the rest, because a room tells of it bit by bit. */
export const patchy = (tree: Tree): boolean => tree.part
/** Among the services of a tree that holds what a room tells of a game. The game itself runs in that room. */
export class Elsewhere extends Context.Service<Elsewhere, true>()("arcadekit/Known/Elsewhere") {}
/** Runs a rule where the game runs, and not on a page that is told of it. */
export const whereItRuns = (node: Live, rule: Effect.Effect<unknown, any, any>): Effect.Effect<void, any, any> =>
  Option.isSome(Context.getOption(node.tree.services, Elsewhere)) ? Effect.void : Effect.asVoid(rule)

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

/** Remember of a node that was just made whether its class hides. That is the same for each of them, so one node tells. */
export function noted(node: Live, all: Map<string, boolean>) {
  const { kind: { key } } = node, hides = node.hidden.some(({ cell }) => cell === undefined), before = all.get(key)
  if (before === undefined) all.set(key, hides)
  else if (before !== hides) {
    throw new TypeError(`${pathOf(node)} ${hides ? "says Known.only" : "does not say Known.only"}, and another ${key} ${hides ? "did not" : "did"}. ` +
      "Then a page cannot tell whether it knows all of them. Say it in each, with Known.everybody where nobody is kept from it")
  }
}
