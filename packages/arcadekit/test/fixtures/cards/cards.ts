/**
 * High Card: both players lay a card face down, and the higher one takes the trick once both are on the table.
 *
 * A contract says what a page can know of a node. The rules are ordinary game code and know more. What is secret is said
 * in one place, at the end: the order of the deck is nobody's, a hand is its player's, and a card that lies face down is a
 * fact to the other player but not which one it is.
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
export class Felt extends Node.Contract<Felt>()("Felt", { left: Schema.Int, trick: Schema.Array(Schema.Int) }) {}
/** One player's side of it. `cards` and `down` say which cards they are, to whoever may know. */
export class Hand extends Node.Contract<Hand>()("Hand", {
  slot: Schema.Int, count: Schema.Int, laid: Schema.Boolean, won: Schema.Int,
  cards: Schema.Array(Schema.Int), down: Schema.NullOr(Schema.Int)
}) {}
/** All that a page needs to know of the game. */
export const TableView = Replica.define({ name: "Table", version: 2, accepts: [Lay], nodes: [Felt, Hand] })

class HandRules extends Node.Service<HandRules>()("HandRules", {
  make: Effect.gen(function*() {
    const { id, slot } = yield* Player.Me
    const cards = yield* Node.state<readonly number[]>([]), down = yield* Node.state<number | null>(null), won = yield* Node.state(0)
    yield* Node.connect(Node.told(Lay), Effect.fnUntraced(function*({ card }) {
      // A page may ask for anything, so the rules check that the card is there and that none lies on the table yet.
      if ((yield* down.get) !== null || !(yield* cards.get).includes(card)) return
      yield* cards.update(all => all.filter(it => it !== card))
      yield* down.set(card)
    }))
    return {
      id, slot, cards: cards.get, down: down.get, won: won.get,
      take: (card: number) => cards.update(all => [...all, card]),
      settle: (wins: boolean) => Effect.andThen(down.set(null), won.update(n => wins ? n + 1 : n))
    }
  })
}) {}

export class Table extends Node.Service<Table>()("CardTable", {
  /** `order` is the deck from the top, for a test. Without it the deck is shuffled. */
  props: Schema.Struct({ order: Schema.optionalKey(Schema.Array(Schema.Int)) }),
  make: Effect.fnUntraced(function*({ order }) {
    const deck = yield* Node.state(order ?? (yield* Random.shuffle(cards)))
    const hands = yield* Player.each("Hands", HandRules), trick = yield* Node.state<readonly number[]>([])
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
    return { left: Effect.map(deck.get, all => all.length), trick: trick.get, hands: hands.all }
  })
}) {}

export const CardGame = Node.simulation(Table, { accepts: [Lay], players: 2, rate: hz })

/** What each player and each spectator sees of it. */
export const dealt = TableView.project(CardGame, [
  Replica.implement(Felt, Table, ({ left, trick }) => ({ left, trick })),
  Replica.implement(Hand, HandRules, ({ id, slot, cards, down, won }, viewer) => ({
    slot, won, count: Effect.map(cards, all => all.length), laid: Effect.map(down, card => card !== null),
    ...(viewer.is(id) ? { cards, down } : { cards: [], down: null })
  }))
])
