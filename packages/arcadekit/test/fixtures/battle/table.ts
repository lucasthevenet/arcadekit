/** High Card once more, as nodes that are named once. */
import { Effect, Schema } from "effect"
import { Message, Node } from "arcadekit"
import { Replica } from "arcadekit/replication"

export class Lay extends Message.player("Cards.Lay", { card: Schema.Int }) {}
export class Deck extends Node.Contract<Deck, { readonly take: (count: number) => Effect.Effect<readonly number[]> }>()("Deck") {}
export class Trick extends Node.Contract<Trick>()("Trick", { left: Schema.Int, cards: Schema.Array(Schema.Int) }) {}
/** Everybody knows how many cards somebody holds, and only they know which. */
export class Hand extends Node.Contract<Hand, {
  readonly take: (cards: readonly number[]) => Effect.Effect<void>
  readonly settle: (wins: boolean) => Effect.Effect<void>
}>()("Hand", {
  slot: Schema.Int, count: Schema.Int, laid: Schema.Boolean, won: Schema.Int,
  cards: Schema.optionalKey(Schema.Array(Schema.Int)), down: Schema.optionalKey(Schema.NullOr(Schema.Int))
}, { accepts: [Lay] }) {}

export class Table extends Node.Service<Table>()("Table", {
  make: Effect.gen(function*() {
    const deck = yield* Replica.server(Deck)
    const trick = yield* Replica.shared(Trick)
    const hands = yield* Replica.visible(Hand, {
      when: Replica.everybody,
      only: { cards: Replica.owner, down: Replica.owner }
    })
    return { deck, trick, hands }
  })
}) {}
