/**
 * The nodes that carry data out of a match. One is an ordinary child of the node that it speaks for: it is given what it
 * says, offers that again as its own, and knows whom it is for and how often it has news.
 */
import * as Effect from "effect/Effect"
import type * as Context from "effect/Context"
import type * as Schema from "effect/Schema"
import { type Live, Making } from "../internal/node/tree.js"
import { capacity } from "../internal/runtime.js"
import * as Node from "../Node.js"
import type * as Player from "../Player.js"

/** What a synchronizer says, with the schema of each field. */
export type Fields = Readonly<Record<string, Schema.ConstraintCodec<any, unknown>>>
/** All of that in plain values. */
export type Values<F extends Fields> = { readonly [K in keyof F]: F[K]["Type"] }
/** What the node offers of it: an Effect for each field, which answers with what it holds now. */
export type Answers<F extends Fields> = { readonly [K in keyof F]: Effect.Effect<F[K]["Type"]> }
/** Where that comes from. An Effect is asked again each time, and a plain value stays. */
export type Sources<F extends Fields> = { readonly [K in keyof F]: F[K]["Type"] | Effect.Effect<F[K]["Type"]> }

/** Somebody at the other end: a player of the match, or a spectator. It is another object in each tick. */
export interface Viewer {
  /** Null for a spectator. */
  readonly player: Player.Info | null
  /** Whether it is this player. */
  readonly is: (player: Player.Id) => boolean
}

/**
 * Who is shown a synchronizer. `"owner"` is the player in whose branch it is, such as one that `Player.each` made.
 *
 * A rule is asked once for each viewer and tick. It runs in the synchronizer, so it can ask for the node that added it and
 * the rest of the game. `known` is whether the viewer was shown it until now, for an edge that is further out on the way
 * back, as in `Interest.radius`.
 */
export type Audience<R = never> = "owner" | ((viewer: Viewer, known: boolean) => boolean | Effect.Effect<boolean, never, R>)

export interface SyncOptions<R = never> {
  /** Who is shown it. Without this everybody in the room is. */
  readonly visibleTo?: Audience<R>
  /** Look for news once per N ticks. Everybody gets the same then. Defaults to 1. */
  readonly every?: number
}

/** A class of synchronizers. Both ends have it, and the rules of the game are not in it. */
export interface Sync<in out Self, in out F extends Fields, out Id extends string = string> extends Context.Service<Self, Answers<F>> {
  new (_: never): { readonly "~arcadekit/Node": Id }
  readonly key: Id
  readonly fields: F
  /** Add one as a child of this node, and say where each field comes from. */
  readonly add: <R = never>(
    name: string, from: Sources<F>, options?: SyncOptions<R>
  ) => Effect.Effect<Answers<F>, never, Node.Current | Making | Node.Deferred<R>>
}

/** What a node was told when it was made a synchronizer. */
export interface Synced {
  readonly fields: Fields
  readonly visibleTo: Audience<any> | undefined
  readonly every: number
}
const synced = new WeakMap<Live, Synced>()
export const syncOf = (node: Live): Synced | undefined => synced.get(node)

/**
 * Define a synchronizer: a node that carries data of a match to the pages that are only shown it. The rules add one to
 * whatever they want to show, and a page follows it with `Node.follow`, as it does any node of a game.
 *
 * It says what it was given and nothing else, so what the node that added it knows besides stays in the room. A node can
 * have several of them, each for somebody else. The first one that it adds stands for the node: its others and all that
 * is further down are below that one, both for a page that follows them and for a viewer who is not shown it.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Node } from "arcadekit"
 * import { Replica } from "arcadekit/replication"
 *
 * // Both ends have these.
 * class HandSync extends Replica.Sync<HandSync>()("HandSync", { count: Schema.Int }) {}
 * class CardsSync extends Replica.Sync<CardsSync>()("CardsSync", { cards: Schema.Array(Schema.Int) }) {}
 *
 * // In the room: everybody is told how many cards there are, and the player whose hand it is also which ones.
 * export class Hand extends Node.Service<Hand>()("Hand", {
 *   make: Effect.gen(function*() {
 *     const cards = yield* Node.state<readonly number[]>([7, 2])
 *     yield* HandSync.add("Sync", { count: Effect.map(cards.get, cards => cards.length) })
 *     yield* CardsSync.add("Cards", { cards: cards.get }, { visibleTo: "owner" })
 *     return { take: (card: number) => cards.update(all => [...all, card]) }
 *   })
 * }) {}
 *
 * // On a page: a view for each hand, and the cards in it where this player may know them.
 * export class CardsSight extends Node.Service<CardsSight>()("CardsSight", {
 *   make: ({ cards }: Node.Observed<typeof CardsSync>) => Effect.succeed({ cards })
 * }) {}
 * export class HandSight extends Node.Service<HandSight>()("HandSight", {
 *   make: Effect.fnUntraced(function*({ count }: Node.Observed<typeof HandSync>) {
 *     yield* Node.follow(CardsSync, CardsSight)
 *     return { count }
 *   })
 * }) {}
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const Sync = <Self>() => <const Id extends string, const F extends Fields>(id: Id, fields: F): Sync<Self, F, Id> => {
  const said = Object.freeze({ ...fields }), names = Object.keys(said)
  interface Given { readonly from: Sources<F>; readonly options: SyncOptions<any> }
  const type = Node.Service<Self>()(id, {
    make: ({ from, options: { visibleTo, every = 1 } }: Given) => Effect.map(Making, node => {
      node.stands = !node.parent?.children.some(other => other !== node && synced.has(other))
      synced.set(node, { fields: said, visibleTo, every: capacity(every) })
      return Object.fromEntries(names.map(name => {
        const source: unknown = from[name]
        return [name, Effect.isEffect(source) ? source : Effect.succeed(source)]
      }))
    })
  }), { add } = type
  return Object.assign(type, {
    fields: said, add: (name: string, from: Sources<F>, options: SyncOptions<any> = {}) => add(name, { from, options })
  }) as unknown as Sync<Self, F, Id>
}

/**
 * Work something out once for each viewer and tick, and use it for every synchronizer that the viewer may be shown. Where
 * somebody stands is the same for all that is around them, so a game with much to show asks for it here.
 *
 * It runs in the first synchronizer that wants it.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Node, Player } from "arcadekit"
 * import { Interest, Replica } from "arcadekit/replication"
 *
 * class FishSync extends Replica.Sync<FishSync>()("FishSync", { x: Schema.Finite, y: Schema.Finite }) {}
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
 * export class Fish extends Node.Service<Fish>()("Fish", {
 *   make: Effect.gen(function*() {
 *     const at = yield* Node.state({ x: 30, y: 0 })
 *     yield* FishSync.add("Sync", { x: Effect.map(at.get, ({ x }) => x), y: Effect.map(at.get, ({ y }) => y) }, {
 *       visibleTo: Effect.fnUntraced(function*(viewer, known) {
 *         const near = yield* lamp(viewer)
 *         return near(yield* at.get, known)
 *       })
 *     })
 *   })
 * }) {}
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
