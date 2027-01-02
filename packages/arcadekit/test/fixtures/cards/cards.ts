/**
 * High Card: both players lay a card face down, and the higher one takes the trick once both are on the table.
 *
 * What a page can know is what the synchronizers of the game say. A hand has two of them: one tells everybody that a card
 * lies face down, and the other tells its player which one it is. Nobody is told the order of the deck, because none of
 * them says it.
 */
import { Effect, Random, Schema } from "effect"
import { Message, Node, Player } from "arcadekit"
import { Replica } from "arcadekit/replication"

/** The room that the server opens and the page asks for. */
export const room = "table", hz = 30

const held = 3
const cards = Array.from({ length: 12 }, (_, i) => i + 1)

/** Lay a card of the own hand face down. */
export class Lay extends Message.player("Cards.Lay", { card: Schema.Int }) {}

/** What lies on the table. */
export class FeltSync extends Replica.Sync<FeltSync>()("FeltSync", { left: Schema.Int, trick: Schema.Array(Schema.Int) }) {}
/** What everybody knows of a player. */
export class HandSync extends Replica.Sync<HandSync>()("HandSync", {
  slot: Schema.Int, count: Schema.Int, laid: Schema.Boolean, won: Schema.Int
}) {}
/** What that player alone knows. */
export class CardsSync extends Replica.Sync<CardsSync>()("CardsSync", {
  cards: Schema.Array(Schema.Int), down: Schema.NullOr(Schema.Int)
}) {}
/** All that a page needs to know of the game. */
export const TableView = Replica.define({ name: "Table", version: 2, accepts: [Lay], nodes: [FeltSync, HandSync, CardsSync] })

class Hand extends Node.Service<Hand>()("Hand", {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me
    const cards = yield* Node.state<readonly number[]>([]), down = yield* Node.state<number | null>(null), won = yield* Node.state(0)
    yield* Node.connect(Node.told(Lay), Effect.fnUntraced(function*({ card }) {
      // A page may ask for anything, so the rules check that the card is there and that none lies on the table yet.
      if ((yield* down.get) !== null || !(yield* cards.get).includes(card)) return
      yield* cards.update(all => all.filter(it => it !== card))
      yield* down.set(card)
    }))
    yield* HandSync.add("Sync", {
      slot, won: won.get, count: Effect.map(cards.get, all => all.length), laid: Effect.map(down.get, card => card !== null)
    })
    yield* CardsSync.add("Cards", { cards: cards.get, down: down.get }, { visibleTo: "owner" })
    return {
      cards: cards.get, down: down.get,
      take: (card: number) => cards.update(all => [...all, card]),
      settle: (wins: boolean) => Effect.andThen(down.set(null), won.update(n => wins ? n + 1 : n))
    }
  })
}) {}

export class Table extends Node.Service<Table>()("Table", {
  /** `order` is the deck from the top, for a test. Without it the deck is shuffled. */
  props: Schema.Struct({ order: Schema.optionalKey(Schema.Array(Schema.Int)) }),
  make: Effect.fnUntraced(function*({ order }) {
    const deck = yield* Node.state(order ?? (yield* Random.shuffle(cards)))
    const hands = yield* Player.each("Hands", Hand), trick = yield* Node.state<readonly number[]>([])
    yield* Node.process(Effect.gen(function*() {
      const all = yield* hands.all, laid = (yield* Effect.forEach(all, hand => hand.down)).flatMap(card => card ?? [])
      if (laid.length === 2) {
        yield* trick.set(laid)
        yield* Effect.forEach(all, (hand, i) => hand.settle(laid[i] === Math.max(...laid)), { discard: true })
      }
      // Everybody has three cards again, for as long as the deck lasts.
      for (const hand of all) {
        const missing = held - (yield* hand.cards).length - ((yield* hand.down) === null ? 0 : 1)
        const top = (yield* deck.get).slice(0, missing)
        yield* Effect.forEach(top, hand.take, { discard: true })
        yield* deck.update(all => all.slice(top.length))
      }
    }))
    yield* FeltSync.add("Sync", { left: Effect.map(deck.get, all => all.length), trick: trick.get })
  })
}) {}

export const CardGame = Node.simulation(Table, { accepts: [Lay], players: 2, rate: hz })
