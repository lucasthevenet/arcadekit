/** PROTOTYPE: a hand that everybody sees, and whose cards are for one. */
import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { Session } from "arcadekit"
import { Replica } from "arcadekit/replication"
import { Lay } from "./fixtures/battle/table.ts"
import { cards, CardGame, Order } from "./fixtures/battle/table-rules.ts"

const play = (order: readonly number[], lay: readonly [number, number]) => Effect.gen(function*() {
  const session = yield* Session.run(CardGame, { people: 2, seed: 1 }).pipe(Effect.provideService(Order, order))
  yield* session.tick()
  const eyes = [0, 1, null].map(slot => slot === null ? null : session.confirmed.players[slot]!.id as string).map(player =>
    ({ eye: cards.open("m", player), decoder: Replica.receiver(cards.view, { player, match: "m" }), sent: [] as string[], saw: [] as object[] }))
  for (let i = 0; i < 20; i++) {
    for (const { eye, decoder, sent, saw } of eyes) {
      const packet = eye.snapshot(session.confirmed)!
      sent.push(packet.replace(/"stream":"[^"]+"/, ""))
      eye.control(decoder.receive(packet).reply)
      saw.push(decoder.latest!.entities.map(({ value }) => ({ ...value.fields, mine: value.mine })))
    }
    const [a, b] = session.confirmed.players
    if (i === 5) session.tell(a!.id, new Lay({ card: lay[0] }))
    if (i === 12) session.tell(b!.id, new Lay({ card: lay[1] }))
    yield* session.tick()
  }
  return eyes
}).pipe(Effect.scoped)

it.effect("shows how many cards somebody holds and not which", () => Effect.gen(function*() {
  const one = yield* play([3, 1, 2, 12, 5, 9, 4, 6, 7, 8, 10, 11], [3, 12])
  const two = yield* play([1, 2, 3, 12, 5, 9, 6, 4, 7, 8, 10, 11], [1, 12])
  const theirs = (at: number) => one[1]!.saw[at] as readonly object[]
  expect(theirs(8)).toEqual([
    { left: 6, cards: [], mine: undefined }, { slot: 0, count: 2, laid: true, won: 0, mine: undefined },
    { slot: 1, count: 3, laid: false, won: 0, cards: [12, 5, 9], down: null, mine: true }
  ])
  expect(theirs(19)[0]).toMatchObject({ left: 4, cards: [3, 12] })
  expect(theirs(19)[2]).toMatchObject({ won: 1, count: 3 })
  // The other hand, the card face down and the rest of the deck differ, and the second player is sent the same until the trick.
  expect(one[1]!.sent.slice(0, 12)).toEqual(two[1]!.sent.slice(0, 12))
  expect(one[2]!.sent.slice(0, 12)).toEqual(two[2]!.sent.slice(0, 12))
  expect(one[0]!.sent.slice(0, 12)).not.toEqual(two[0]!.sent.slice(0, 12))
}))
