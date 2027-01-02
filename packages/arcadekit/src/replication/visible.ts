/**
 * PROTOTYPE: the nodes of a match, named by their contracts, and who sees them. It is written once and runs on both sides.
 * The server makes each with the rules that the game lists, and a page draws those that its players are told of.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import { offered } from "../internal/node/branches.js"
import { Into, type Kind, type Live, pathOf } from "../internal/node/tree.js"
import { followedBy } from "../internal/page/follow.js"
import { following } from "../internal/page/seats.js"
import {
  type Contract, type Current, type Deferred, type Described, group, type Implements, type InMatch, type Later, type Making,
  type Many, type Missable, type Wiring
} from "../Node.js"
import { each, type Info } from "../Player.js"
import { type AnyNode, fieldsOf } from "./scene.js"

/** What is known of a node beside what it offers. */
export interface Shown {
  /** The player whose branch it is in. */
  readonly owner: Info | undefined
  /** Whether this viewer has seen it until now. */
  readonly known: boolean
}
/** Asked for each viewer, where null is a spectator, and then for each node. Only `true` lets something through. */
export type See<in Node> = (viewer: Info | null) => (node: Node, shown: Shown) => boolean
type Answer<Node, R> = See<Node> | Effect.Effect<See<Node>, never, R>

export interface Rule {
  readonly when: (all: readonly any[]) => Answer<any, never>
  readonly only: readonly (readonly [field: string, when: Rule["when"]])[]
}
const key = "arcadekit/Replica"
export const ruleOf = (node: Live) => node.parts.get(key) as Rule | undefined

/** What a page has for the nodes of a match, by the names of their contracts. */
export class Drawing extends Context.Service<Drawing, {
  readonly match: Live
  readonly kinds: ReadonlyMap<string, Kind>
}>()("arcadekit/Replica/Drawing") {}

/** One node of the match, one for each player, or as many as the rules make. */
type How = "one" | "each" | "many"
interface Asked {
  readonly contract: Contract<any, any>
  readonly how: How
  /** Without one nobody is told of it. */
  readonly rule: Rule | undefined
  /** Whether players are only told of their own. */
  readonly mine?: boolean
}

const ofServer = (what: string) => new TypeError(`${what} is only on the server`)
const nameOf = ({ key }: Contract<any, any>) => key.replaceAll("/", ".")

function ruled(into: Live, { contract, how, rule }: Asked) {
  const type = into.tree.root.kind.nodes?.get(contract.key) as any, name = nameOf(contract)
  if (!type) throw new TypeError(`Nothing says how ${contract.key} is made. List it in the \`nodes\` of ${into.tree.root.kind.key}`)
  const made: Effect.Effect<unknown, never, any> = how === "one" ? type.add(name) : how === "each" ? each(name, type) : group(name, type)
  return Effect.tap(made, () => Effect.sync(() => {
    if (rule) into.children.find(child => child.name === name)!.parts.set(key, rule)
  }))
}

/** The fields of the one node of a contract, which a page may ask for before it is told of the node. */
const one = (contract: AnyNode, members: () => readonly Live[]) => Object.fromEntries(fieldsOf(contract).map(([name]) => [name, Effect.suspend(() => {
  const [node] = members()
  if (!node) throw new TypeError(`This page is not told of ${contract.key} yet`)
  return offered<Record<string, Effect.Effect<unknown>>>(node)[name]!
})]))

function drawn(into: Live, { contract, how, rule, mine = false }: Asked, { match, kinds }: Drawing["Service"]) {
  const hidden = { spawn: () => Effect.die(ofServer(contract.key)) }
  if (!rule) return Effect.succeed(new Proxy({}, {
    get: (_, name) => {
      if (typeof name === "string" && !name.startsWith("~")) throw ofServer(contract.key)
    }
  }))
  const kind = kinds.get(contract.key)
  const from = followedBy(into)?.match.node === match ? undefined : match
  const added = kind ? Effect.map(following(contract.key, kind, from, mine), () => into.children.at(-1)) : Effect.undefined
  return Effect.map(added, holder => {
    const members = () => holder?.children.filter(it => !it.freed && it.shape) ?? []
    return how === "one" ? one(contract as AnyNode, members) : { all: Effect.sync(() => members().map(offered)), ...(how === "many" && hidden) }
  })
}

const named = (asked: Asked): Effect.Effect<any, never, any> => Effect.flatMap(Into, into => {
  if (!into.tree.page) return ruled(into, asked)
  return Effect.flatMap(Effect.serviceOption(Drawing), found => {
    if (found._tag === "None") throw new TypeError(`${pathOf(into)} names ${asked.contract.key}, and only Replica.add says how a page draws one`)
    return drawn(into, asked, found.value)
  })
})

// ---------------------------------------------------------------------------------------------------------------------

type ShapeOf<C> = C extends Context.Service<any, infer Shape> ? Shape : never
type AnyMany = Many<AnyNode>
type OneOf<C> = C extends Many<infer One> ? One : C
/** What naming a contract asks for: somebody who knows how it is made. */
type Naming<C> = Current | Making | Wiring | Later<InMatch>
  | (OneOf<C> extends { readonly key: infer Id extends string } ? Implements<Id> : never)
/** The nodes that there are, on this side. */
export interface Nodes<out Shape> {
  readonly all: Effect.Effect<readonly Shape[]>
}
/** Nodes that the rules make when they like. A page cannot. */
export interface Spawned<out Shape> extends Nodes<Shape> {
  readonly spawn: () => Effect.Effect<Shape>
}
/** The fields that the contract can do without. */
type OnlySome<C> = C extends Described<any, any, any, infer M, any> ? Missable<M> : never
export interface Visible<C, R1, R2> {
  /**
   * Runs on the server, once in a tick, with all of them, and may read the game. So what it works out for a team is worked
   * out once.
   */
  readonly when: (all: readonly ShapeOf<OneOf<C>>[]) => Answer<ShapeOf<OneOf<C>>, R1>
  /** Holds back fields that the contract can do without. */
  readonly only?: { readonly [K in OnlySome<OneOf<C>>]?: (all: readonly ShapeOf<OneOf<C>>[]) => Answer<ShapeOf<OneOf<C>>, R2> }
}

/** Everybody, a spectator included. */
export const everybody = (): See<unknown> => () => () => true
/** The player in whose branch it is. */
export const owner = (): See<unknown> => viewer => (_, { owner }) => viewer !== null && owner?.id === viewer.id
const only = (when: Rule["when"]): Rule => ({ when, only: [] })

/** A node that stays on the server. No page hears of it, and what it offers is not there on a page. */
export const server = <C extends Contract<any, any>>(contract: C): Effect.Effect<ShapeOf<C>, never, Naming<C>> =>
  named({ contract, how: "one", rule: undefined })

/** One node that everybody sees, a spectator included, or with `Node.many` those that the rules make. */
export const shared: {
  <C extends AnyMany>(contract: C): Effect.Effect<Spawned<ShapeOf<C["many"]>>, never, Naming<C>>
  <C extends AnyNode>(contract: C): Effect.Effect<ShapeOf<C>, never, Naming<C>>
} = (contract: AnyNode | AnyMany) => named({
  ...("many" in contract ? { contract: contract.many, how: "many" } : { contract, how: "one" }), rule: only(everybody)
})

/** One for each player, and nobody sees that of another. */
export const owned = <C extends AnyNode>(contract: C): Effect.Effect<Nodes<ShapeOf<C>>, never, Naming<C>> =>
  named({ contract, how: "each", rule: only(owner), mine: true })

/**
 * One for each player, or with `Node.many` those that the rules make. `when` says who sees them. What is in a node that
 * somebody does not see, they do not see either.
 */
export const visible: {
  <C extends AnyMany, R1 = never, R2 = never>(
    contract: C, options: Visible<C, R1, R2>
  ): Effect.Effect<Spawned<ShapeOf<C["many"]>>, never, Naming<C> | Deferred<R1> | Deferred<R2>>
  <C extends AnyNode, R1 = never, R2 = never>(
    contract: C, options: Visible<C, R1, R2>
  ): Effect.Effect<Nodes<ShapeOf<C>>, never, Naming<C> | Deferred<R1> | Deferred<R2>>
} = (contract: AnyNode | AnyMany, options: Visible<any, any, any>) => named({
  ...("many" in contract ? { contract: contract.many, how: "many" } : { contract, how: "each" }),
  rule: { when: options.when as never, only: Object.entries(options.only ?? {}) as never }
})
