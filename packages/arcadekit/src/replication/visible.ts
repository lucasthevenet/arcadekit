/** PROTOTYPE: who sees a node that a game adds. Nobody does, until the node that adds it says so. */
import * as Effect from "effect/Effect"
import { Into, type Live, type Making as IsMade, pathOf } from "../internal/node/tree.js"
import type { Class, Deferred, Group, Keeps, Missable } from "../Node.js"
import type { Branches, Group as Picked, Info } from "../Player.js"
import type { AnyNode } from "./scene.js"

/** What is known of a node beside what it offers. */
export interface Shown {
  /** The player whose branch it is in. */
  readonly owner: Info | undefined
  /** Whether this viewer has seen it until now. */
  readonly known: boolean
}
/** Asked for each viewer, where null is a spectator, and then for each node. Only `true` lets something through. */
export type See<in Node> = (viewer: Info | null) => (node: Node, shown: Shown) => boolean
/** What a rule is given of a node: all that its rules make. */
export type Made<T> = T extends Class<any, any, any, any, any, infer Shape> ? Shape : never
type Answer<Node, R> = See<Node> | Effect.Effect<See<Node>, never, R>

/** The nodes that were added: the members, for a group or the branches of players. */
type Added<A> = A extends Branches<infer One> ? One : A extends Group<any, infer One> ? One : A extends Picked<infer One, any> ? One : A
type Contracted<A> = Added<A> extends Keeps<AnyNode> ? unknown
  : { readonly "~arcadekit/Replica": "A page can be shown only a node of Node.implement whose contract says what it has" }
/** The fields that the contract can do without. */
type OnlySome<Node> = Node extends { readonly "~arcadekit/Node/Keeps": () => { readonly members: infer M } } ? Missable<M> : never
type Only<Node, R> = { readonly [K in OnlySome<Node>]?: (all: readonly Node[]) => Answer<Node, R> }

export interface Rule {
  readonly when: (all: readonly any[]) => Answer<any, never>
  readonly only: readonly (readonly [field: string, when: Rule["when"]])[]
}
const key = "arcadekit/Replica"
export const ruleOf = (node: Live) => node.parts.get(key) as Rule | undefined

/**
 * Add something and say who sees it: one node, those of a group, or the branches of the players. It gives back what was
 * added. `when` runs once in a tick with all of them, and may read the game, so what it works out for a team is worked out
 * once. `only` holds back fields that the contract can do without.
 *
 * What is below a node that somebody does not see, they do not see either.
 */
export const visible = <A, R, R1 = never, R2 = never>(
  added: Effect.Effect<A, never, R> & Contracted<A>,
  options: { readonly when: (all: readonly Added<A>[]) => Answer<Added<A>, R1>; readonly only?: Only<Added<A>, R2> }
): Effect.Effect<A, never, R | IsMade | Deferred<R1> | Deferred<R2>> => Effect.flatMap(Into, parent => {
  const had = new Set(parent.children)
  return Effect.tap(added as Effect.Effect<A>, () => Effect.sync(() => {
    const [node, ...more] = parent.children.filter(child => !had.has(child))
    if (!node || more.length > 0) throw new TypeError(`${pathOf(parent)} says who sees something that is not one node, group or set of branches it adds`)
    if (ruleOf(node)) throw new TypeError(`${pathOf(node)} is said twice to be seen`)
    node.parts.set(key, { when: options.when as never, only: Object.entries(options.only ?? {}) as never } satisfies Rule)
  }))
}) as never

/** Everybody, a spectator included. */
export const everybody = (): See<unknown> => () => () => true
/** The player in whose branch it is. */
export const owner = (): See<unknown> => viewer => (_, { owner }) => viewer !== null && owner?.id === viewer.id
/** Everybody sees it, a spectator included. */
export const shared = <A, R>(added: Effect.Effect<A, never, R> & Contracted<A>) => visible(added, { when: everybody })
/** Each player sees what is in their own branch. */
export const owned = <A, R>(added: Effect.Effect<A, never, R> & Contracted<A>) => visible(added, { when: owner })
