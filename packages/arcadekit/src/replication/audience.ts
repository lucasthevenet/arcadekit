/**
 * Who is shown a node, and what of it. The contract says which fields are for its owner alone. Who knows of the node at
 * all can change while it lives, so its rules say that.
 */
import * as Effect from "effect/Effect"
import { type Live, Making } from "../internal/node/tree.js"
import { type OwnerOnly, ownerOnly, type Written } from "../internal/node/fields.js"
import type { Deferred } from "../Node.js"
import type * as Player from "../Player.js"

/**
 * Say that only its owner gets to know a field of a contract: the player in whose branch the node is, such as one that
 * `Player.each` made. Nobody else is sent it, and nothing tells them that it has changed.
 *
 * The rules offer the plain value, because they know it in any case. On a page the field is an `Option`, which has nothing
 * in it for another player and for a spectator.
 *
 * @example
 * ```ts
 * import { Effect, Option, Schema } from "effect"
 * import { Node } from "arcadekit"
 * import { Replica } from "arcadekit/replication"
 *
 * class Hand extends Node.Contract<Hand>()("Hand", {
 *   count: Schema.Int,
 *   cards: Replica.owner(Schema.Array(Schema.Int))
 * }) {}
 *
 * // In the room: the rules know all of it.
 * export const HandRules = Node.implement(Hand, {
 *   make: Effect.gen(function*() {
 *     const cards = yield* Node.state<readonly number[]>([7, 2])
 *     return { count: Effect.map(cards.get, cards => cards.length), cards: cards.get }
 *   })
 * })
 *
 * // On a page: the cards, or only how many there are.
 * export class HandSight extends Node.Service<HandSight>()("HandSight", {
 *   make: ({ count, cards }: Node.Observed<typeof Hand>) => Effect.succeed({
 *     text: Effect.map(Effect.all([cards, count]), ([cards, count]) =>
 *       Option.match(cards, { onSome: cards => cards.join(" "), onNone: () => `${count} cards` }))
 *   })
 * }) {}
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const owner: <S extends Written>(schema: S) => OwnerOnly<S> = ownerOnly

/** Somebody at the other end: a player of the match, or a spectator. It is another object in each tick. */
export interface Viewer {
  /** Null for a spectator. */
  readonly player: Player.Info | null
  /** Whether it is this player. */
  readonly is: (player: Player.Id) => boolean
}

export type Rule = (viewer: Viewer, known: boolean) => boolean | Effect.Effect<boolean, never, any>
const rules = new WeakMap<Live, Rule>()
/** The rule of a node that says who knows of it. Without one everybody does. */
export const ruleOf = (node: Live): Rule | undefined => rules.get(node)

/**
 * Say in `make` who is shown this node. For somebody else it is not there, and neither is anything below it. Without this
 * everybody in the room is shown it.
 *
 * The rule is asked once for each viewer and tick. It runs in the node, so it can ask for the rest of the game. `known` is
 * whether the viewer was shown the node until now, for an edge that is further out on the way back, as in
 * `Interest.radius`. What is the same for every node that a viewer may see is worked out once with {@link perViewer}.
 *
 * It is about who is sent the node. A page that runs the match itself, as with `Session.add`, has all nodes of it.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Node, Player } from "arcadekit"
 * import { Replica } from "arcadekit/replication"
 *
 * class Trap extends Node.Contract<Trap>()("Trap", { x: Schema.Finite }) {}
 *
 * // Whoever laid it sees it, and the others do once it has gone off.
 * export const TrapRules = Node.implement(Trap, {
 *   make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
 *     const { id } = yield* Player.Me, sprung = yield* Node.state(false)
 *     yield* Replica.visibleTo(viewer => viewer.is(id) ? true : sprung.get)
 *     return { x: Effect.succeed(x), spring: sprung.set(true) }
 *   })
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const visibleTo = <R = never>(
  rule: (viewer: Viewer, known: boolean) => boolean | Effect.Effect<boolean, never, R>
): Effect.Effect<void, never, Making | Deferred<R>> => Effect.map(Making, node => {
  if (rules.has(node)) throw new TypeError(`${node.kind.key} says twice to whom it is visible. Decide it in one Replica.visibleTo`)
  rules.set(node, rule)
}) as never

/**
 * Work something out once for each viewer and tick, and use it for every node that the viewer may see. Where somebody
 * stands is the same for all that is around them, so a game with many nodes asks for it here.
 *
 * It runs in the first node that wants it.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Node, Player } from "arcadekit"
 * import { Interest, Replica } from "arcadekit/replication"
 *
 * class Fish extends Node.Contract<Fish>()("Fish", { x: Schema.Finite, y: Schema.Finite }) {}
 *
 * class Diver extends Node.Service<Diver>()("Diver", {
 *   make: Effect.gen(function*() {
 *     const { id } = yield* Player.Me, at = yield* Node.state({ x: 0, y: 0 })
 *     return { id, at: at.get }
 *   })
 * }) {}
 *
 * const lamp = Replica.perViewer(Effect.fnUntraced(function*(viewer) {
 *   const diver = (yield* Node.all(Diver)).find(({ id }) => viewer.is(id))
 *   return diver ? Interest.radius(yield* diver.at, { enter: 50, exit: 60 }) : () => false
 * }))
 *
 * export const FishRules = Node.implement(Fish, {
 *   make: Effect.gen(function*() {
 *     const at = yield* Node.state({ x: 30, y: 0 })
 *     yield* Replica.visibleTo(Effect.fnUntraced(function*(viewer, known) {
 *       const near = yield* lamp(viewer)
 *       return near(yield* at.get, known)
 *     }))
 *     return { x: Effect.map(at.get, ({ x }) => x), y: Effect.map(at.get, ({ y }) => y) }
 *   })
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const perViewer = <A, R>(ask: (viewer: Viewer) => Effect.Effect<A, never, R>): (viewer: Viewer) => Effect.Effect<A, never, R> => {
  // Every tick has a viewer of its own.
  const known = new WeakMap<Viewer, Effect.Effect<A>>()
  return viewer => known.get(viewer) ?? Effect.map(ask(viewer), answer => {
    known.set(viewer, Effect.succeed(answer))
    return answer
  })
}

export const viewerOf = (player: Player.Info | null): Viewer =>
  Object.freeze({ player, is: (id: Player.Id) => player !== null && player.id === id })
