/**
 * What a viewer sees of a node. A contract says which data there is, and the rules of a game have all of it. An
 * implementation stands between the two: it is asked once for each viewer, and what it answers is all that leaves.
 */
import * as Effect from "effect/Effect"
import type * as Player from "../Player.js"
import type { Live, Run } from "../internal/node/tree.js"
import type { Contract } from "./model.js"

/** Somebody at the other end: a player of the match, or a spectator. It is another object in each tick. */
export interface Viewer {
  /** Null for a spectator. */
  readonly player: Player.Info | null
  /** Whether it is this player. */
  readonly is: (player: Player.Id) => boolean
}

/** What one viewer sees of one node: each field of the contract, as a value or as an Effect that answers with it. */
export type Seen<C extends Contract> = {
  readonly [K in keyof C["data"]]: C["data"][K]["Type"] | Effect.Effect<C["data"][K]["Type"], never, any>
}
type Answer<C extends Contract> = Seen<C> | null

/** One way for the nodes of a contract to be there for a viewer. */
export interface Implementation<out C extends Contract = Contract> {
  readonly contract: C
  /** The class of the game whose nodes it shows. */
  readonly rules: string
  /** @internal */
  readonly see: (node: never, viewer: Viewer, known: boolean) => Answer<Contract> | Effect.Effect<Answer<Contract>, never, any>
}

/** The rules of a node: a class that a game makes nodes of, with all that its `make` returns. */
interface Rules<out Made> {
  readonly key: string
  readonly make: (props: never) => Effect.Effect<Made, never, any>
}

/** What an answer has besides the fields of its contract. */
type Extra<C extends Contract, Given> = Given extends null ? never
  : Given extends Effect.Effect<infer A, any, any> ? Extra<C, A> : Exclude<keyof Given, keyof C["data"]>
/** Says at compile time what an answer would have told that is not in the contract. */
type Within<C extends Contract, Given> = [Extra<C, Given>] extends [never] ? unknown
  : { readonly "~arcadekit/NotInContract": Extra<C, Given> }

/** Says at compile time which contracts are still without an implementation. */
export type Covering<C extends Contract, Shown extends Implementation> = [Exclude<C["key"], Shown["contract"]["key"]>] extends [never] ? unknown
  : { readonly "~arcadekit/Missing": `Replica.implement(${Exclude<C["key"], Shown["contract"]["key"]>})` }

/**
 * Say what each viewer sees of the nodes of one class. It is a second implementation of a contract: the first one has the
 * rules, and runs in the room alone. This one gets such a node and a viewer, and answers with the fields of the contract.
 *
 * `null` hides the node and all below it. It runs in the node, so it can ask for the nodes above. `known` says whether the
 * viewer was shown the node until now, for an edge that is further out on the way back, as in `Interest.radius`.
 *
 * Several classes can have an implementation of the same contract, and the page does not learn which one a node is of.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Node, Player } from "arcadekit"
 * import { Replica } from "arcadekit/replication"
 *
 * class Hand extends Node.Contract<Hand>()("Hand", { count: Schema.Int, cards: Schema.Array(Schema.Int) }) {}
 *
 * class HandRules extends Node.Service<HandRules>()("HandRules", {
 *   make: Effect.gen(function*() {
 *     const { id } = yield* Player.Me, cards = yield* Node.state<readonly number[]>([7, 2])
 *     return { id, cards: cards.get }
 *   })
 * }) {}
 *
 * export const HandShown = Replica.implement(Hand, HandRules, (hand, viewer) => ({
 *   count: Effect.map(hand.cards, cards => cards.length),
 *   cards: viewer.is(hand.id) ? hand.cards : []
 * }))
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const implement = <C extends Contract, Made, const Given extends Answer<C> | Effect.Effect<Answer<C>, never, any>>(
  contract: C, rules: Rules<Made>, see: ((node: Made, viewer: Viewer, known: boolean) => Given) & Within<C, Given>
): Implementation<C> => {
  if (!("data" in contract)) {
    throw new TypeError(`${(contract as Contract).key} has no fields. Give Node.Contract a schema for each: Node.Contract<Self>()("Name", { count: Schema.Int })`)
  }
  return Object.freeze({ contract, rules: rules.key, see: see as unknown as Implementation["see"] })
}

/**
 * Work something out once for each viewer and tick, and use it for every node that the viewer may see. Where somebody
 * stands is the same for all that is around them, so a game with many nodes asks for it here.
 *
 * It runs in the first node that wants it, so it can ask for the nodes that are above all of them.
 *
 * @example
 * ```ts
 * import { Effect, Option, Schema } from "effect"
 * import { Node, Player } from "arcadekit"
 * import { Interest, Replica } from "arcadekit/replication"
 *
 * class Fish extends Node.Contract<Fish>()("Fish", { x: Schema.Finite, y: Schema.Finite }) {}
 *
 * class Diver extends Node.Service<Diver>()("Diver", {
 *   make: Effect.map(Node.state({ x: 0, y: 0 }), at => ({ at: at.get }))
 * }) {}
 * class FishRules extends Node.Service<FishRules>()("FishRules", {
 *   make: Effect.map(Node.state({ x: 30, y: 0 }), at => ({ at: at.get }))
 * }) {}
 * class Reef extends Node.Service<Reef>()("Reef", {
 *   make: Effect.gen(function*() {
 *     const divers = yield* Player.each("Divers", Diver)
 *     yield* FishRules.add("Fish")
 *     return { of: divers.of }
 *   })
 * }) {}
 *
 * const lamp = Replica.perViewer(Effect.fnUntraced(function*({ player }) {
 *   const diver = player && Option.getOrUndefined(yield* (yield* Reef).of(player.id))
 *   return diver ? Interest.radius(yield* diver.at, { enter: 50, exit: 60 }) : () => false
 * }))
 *
 * export const FishShown = Replica.implement(Fish, FishRules, Effect.fnUntraced(function*(fish, viewer, known) {
 *   const near = yield* lamp(viewer), at = yield* fish.at
 *   return near(at, known) ? at : null
 * }))
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const perViewer = <A>(ask: (viewer: Viewer) => Effect.Effect<A, never, any>): (viewer: Viewer) => Effect.Effect<A> => {
  // Every tick has a viewer of its own.
  const known = new WeakMap<Viewer, Effect.Effect<A>>()
  return viewer => known.get(viewer) ?? Effect.map(ask(viewer), answer => {
    known.set(viewer, Effect.succeed(answer))
    return answer
  }) as Effect.Effect<A>
}

export const viewerOf = (player: Player.Info | null): Viewer =>
  Object.freeze({ player, is: (id: Player.Id) => player !== null && player.id === id })

export type Data = Record<string, unknown>

/** Every field as a value, or an Effect of that when one of them has to be asked. */
function answered({ key, data: fields }: Contract, answer: Answer<Contract>): Data | null | Run<Data> {
  if (answer === null) return null
  const data: Data = { ...answer }, asks: Run[] = []
  for (const name of Object.keys(data)) {
    // What the contract does not have is a mistake, which could have told something.
    if (!Object.hasOwn(fields, name)) throw new TypeError(`${key} has no field ${name}`)
    const value = data[name]
    if (Effect.isEffect(value)) asks.push(Effect.map(value as Run<unknown>, value => { data[name] = value }))
  }
  return asks.length === 0 ? data : Effect.as(asks.length === 1 ? asks[0]! : Effect.all(asks, { discard: true }), data)
}

/** What a viewer sees of a node, or null when it sees none of it. Only what has to be asked takes an Effect, which is for that node to run. */
export function seen({ see, contract }: Implementation, live: Live, viewer: Viewer, known: boolean): Data | null | Run<Data | null> {
  const answer = see(live.shape!.of as never, viewer, known)
  if (!Effect.isEffect(answer)) return answered(contract, answer)
  return Effect.flatMap(answer as Run<Answer<Contract>>, answer => {
    const data = answered(contract, answer)
    return Effect.isEffect(data) ? data : Effect.succeed(data)
  })
}
