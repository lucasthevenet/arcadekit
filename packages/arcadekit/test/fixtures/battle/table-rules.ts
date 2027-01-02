import { Effect, Schema } from "effect"
import { Node, Player } from "arcadekit"
import { Replica } from "arcadekit/replication"
import { Cards, Hand, Lay, Table } from "./table-nodes.ts"

const HandRules = Node.implement(Hand, {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me
    const cards = yield* Node.state<readonly number[]>([]), down = yield* Node.state<number | null>(null), won = yield* Node.state(0)
    yield* Node.connect(Node.told(Lay), Effect.fnUntraced(function*({ card }) {
      if ((yield* down.get) !== null || !(yield* cards.get).includes(card)) return
      yield* cards.update(all => all.filter(it => it !== card))
      yield* down.set(card)
    }))
    return {
      slot: Effect.succeed(slot), cards: cards.get, down: down.get, won: won.get,
      count: Effect.map(cards.get, all => all.length), laid: Effect.map(down.get, card => card !== null),
      take: (card: number) => cards.update(all => [...all, card]),
      settle: (wins: boolean) => Effect.andThen(down.set(null), won.update(n => wins ? n + 1 : n))
    }
  })
})
const TableRules = Node.implement(Table, {
  props: Schema.Struct({ order: Schema.Array(Schema.Int) }),
  make: Effect.fnUntraced(function*({ order }: { readonly order: readonly number[] }) {
    const deck = yield* Node.state(order), trick = yield* Node.state<readonly number[]>([])
    const hands = yield* Player.each("Hands", HandRules)
    yield* Node.process(Effect.gen(function*() {
      const all = yield* hands.all, laid = (yield* Effect.forEach(all, hand => hand.down)).flatMap(card => card ?? [])
      if (laid.length === 2) {
        yield* trick.set(laid)
        yield* Effect.forEach(all, (hand, i) => hand.settle(laid[i] === Math.max(...laid)), { discard: true })
      }
      for (const hand of all) {
        const top = (yield* deck.get).slice(0, 3 - (yield* hand.count) - ((yield* hand.laid) ? 1 : 0))
        yield* Effect.forEach(top, hand.take, { discard: true })
        yield* deck.update(all => all.slice(top.length))
      }
    }))

    // A node that shows itself goes by its contract.
    yield* Replica.shared(Table)
    yield* Replica.visible(HandRules, { when: Replica.everybody, only: { cards: Replica.owner, down: Replica.owner } })
    return { left: Effect.map(deck.get, all => all.length), trick: trick.get }
  })
})
export const CardGame = Node.simulation(TableRules, { accepts: [Lay], players: 2 })
export const cards = Replica.reveal(Cards, CardGame)
