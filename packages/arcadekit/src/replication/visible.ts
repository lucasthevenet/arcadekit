/** PROTOTYPE: who sees the nodes of a game, said by a node for those of a class in and below it. Without it, nobody does. */
import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import { type Live, Making, pathOf } from "../internal/node/tree.js"
import type { Class, Deferred, Making as IsMade } from "../Node.js"
import type { Info } from "../Player.js"

/** What is known of a node beside what it offers. */
export interface Shown {
  /** The player whose branch it is in. */
  readonly owner: Info | undefined
  /** Whether this viewer has seen it until now. */
  readonly known: boolean
}
/** Asked for each viewer, where null is a spectator, and then for each node. Only `true` lets something through. */
export type See<in Node> = (viewer: Info | null) => (node: Node, shown: Shown) => boolean
/** What a rule is given of a node: all that its rules make, or what its contract says when it is named by that. */
export type Made<T> = T extends Class<any, any, any, any, any, infer Shape> ? Shape : Offered<T>
type Offered<T> = T extends Context.Service<any, infer Shape> ? Shape : never
type Answer<Node, R> = See<Node> | Effect.Effect<See<Node>, never, R>
type OnlySome<Shape> = {
  [K in keyof Shape]-?: Shape[K] extends Effect.Effect<infer A, any, any> ? undefined extends A ? K : never : never
}[keyof Shape]

export interface Rule {
  readonly when: (all: readonly any[]) => Answer<any, never>
  readonly only: readonly (readonly [field: string, when: Rule["when"]])[]
}
const key = "arcadekit/Replica"
export const rulesOf = (node: Live) => node.parts.get(key) as ReadonlyMap<string, Rule> | undefined

/**
 * Let players see the nodes of a class that are in or below this one. `when` runs once in a tick with all of them, and may
 * read the game, so what it works out for a team is worked out once. `only` holds back fields that the contract can do without.
 */
export const visible = <T extends Context.Service<any, any>, R = never, RO = never>(
  type: T, options: {
    readonly when: (all: readonly Made<T>[]) => Answer<Made<T>, R>
    readonly only?: { readonly [K in OnlySome<Offered<T>>]?: (all: readonly Made<T>[]) => Answer<Made<T>, RO> }
  }
): Effect.Effect<void, never, IsMade | Deferred<R> | Deferred<RO>> => Effect.map(Making, node => {
  const rules = (rulesOf(node) ?? new Map()) as Map<string, Rule>
  if (rules.has(type.key)) throw new TypeError(`${pathOf(node)} says twice who sees ${type.key}`)
  node.parts.set(key, rules.set(type.key, { when: options.when as never, only: Object.entries(options.only ?? {}) as never }))
}) as never

/** Everybody, a spectator included. */
export const everybody = (): See<unknown> => () => () => true
/** The player in whose branch it is. */
export const owner = (): See<unknown> => viewer => (_, { owner }) => viewer !== null && owner?.id === viewer.id
/** Everybody sees them, a spectator included. */
export const shared = <T extends Context.Service<any, any>>(type: T) => visible(type, { when: everybody })
/** Each player sees those in their own branch. */
export const owned = <T extends Context.Service<any, any>>(type: T) => visible(type, { when: owner })
