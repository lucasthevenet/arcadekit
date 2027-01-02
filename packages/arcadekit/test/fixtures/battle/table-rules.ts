import { Context, Effect } from "effect"
import { Node, Player } from "arcadekit"
import { Replica } from "arcadekit/replication"
import { Deck, Hand, Lay, Table, Trick } from "./table.ts"

export class Order extends Context.Service<Order, readonly number[]>()("Order") {}

const DeckRules = Node.implement(Deck, {
  make: Effect.gen(function*() {
    const cards = yield* Node.state(yield* Order)
    return {
      left: Effect.map(cards.get, all => all.length),
      take: (count: number) => Effect.flatMap(cards.get, all => Effect.as(cards.set(all.slice(count)), all.slice(0, count)))
    }
  })
})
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
      take: (more: readonly number[]) => cards.update(all => [...all, ...more]),
      settle: (wins: boolean) => Effect.andThen(down.set(null), won.update(n => wins ? n + 1 : n))
    }
  })
})
const TrickRules = Node.implement(Trick, {
  make: Effect.gen(function*() {
    const cards = yield* Node.state<readonly number[]>([]), left = yield* Node.state((yield* Order).length)
    yield* Node.process(Effect.gen(function*() {
      const { deck, hands } = yield* Table
      const all = yield* hands.all, laid = (yield* Effect.forEach(all, hand => hand.down)).flatMap(card => card ?? [])
      if (laid.length === 2) {
        yield* cards.set(laid)
        yield* Effect.forEach(all, (hand, i) => hand.settle(laid[i] === Math.max(...laid)), { discard: true })
      }
      for (const hand of all) {
        const more = yield* deck.take(3 - (yield* hand.count) - ((yield* hand.laid) ? 1 : 0))
        yield* hand.take(more)
        yield* left.update(n => n - more.length)
      }
    }))
    return { cards: cards.get, left: left.get }
  })
})
export const CardGame = Node.simulation(Table, { accepts: [Lay], players: 2, nodes: [DeckRules, HandRules, TrickRules] })
export const cards = Replica.reveal(CardGame)
