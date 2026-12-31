/** A page in a room of a game with `authority: "server"`: what its own player may know, and how what that player does gets to the room. */
import { Context, Effect, Layer, Option, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { Dive, type Reef, ReefGame } from "./fixtures/secrets/secrets.ts"
import { hosted } from "./hosted.ts"
import { many, openHost } from "./hosting.ts"

describe("a survey that two pilots dive", () => {
  it("tells each page the orders of its own pilot and what is in its sonar", () => {
    // Amber takes the first specimen on its right, and goes on to its next order.
    const match = hosted(ReefGame, Context.empty(), ["0", "1"], {}, tick => ({ [Dive.Move.x.id]: tick < 60 ? 1 : 0 }))
    const pages = [["0"], ["1"], []].map(ids => match.page(ids))
    const packets = pages.map(() => "")
    for (let i = 0; i < 90; i++) {
      match.tick()
      pages.forEach((page, at) => { packets[at] += new TextDecoder().decode(page.take()) })
      for (const page of pages) expect(page.differs()).toBeUndefined()
    }
    const known = pages.map(page => page.showing.eye(page.ids)!.view.read(reef => {
      const { pilots, specimens } = reef as Context.Service.Shape<typeof Reef>
      return Effect.gen(function*() {
        const orders = yield* Effect.forEach(yield* pilots, ({ target, count }) => Effect.option(Effect.all([target, count])))
        return { orders: orders.map(Option.isSome), specimens: (yield* specimens).length }
      })
    }))
    expect(known.map(({ orders }) => orders)).toEqual([[true, false], [false, true], [false, false]])
    const [amber, aqua, watcher] = known.map(({ specimens }) => specimens)
    expect(watcher).toBe(0)
    for (const seen of [amber!, aqua!]) {
      expect(seen).toBeGreaterThan(0)
      expect(seen).toBeLessThan(25)
    }
    // Whoever watches is not even told the names of what is hidden.
    expect(packets[0]).toMatch(/Starfish|Scallop|Pearl/)
    expect(packets[2]).not.toMatch(/Starfish|Scallop|Pearl/)
  })
})

const Cards = Input.actions("Cards", { Clear: Input.button(), Fan: Input.axis() })
const CardsKeys = Input.bind(Cards, { Clear: [], Fan: [Input.wheel("y")] })
class Play extends Message.player("Cards.Play", { card: Schema.Int }) {}
class Whisper extends Message.player("Cards.Whisper", { text: Schema.String }) {}
class Hand extends Node.Service<Hand>()("Hand", {
  make: Effect.gen(function*() {
    const { id } = yield* Player.Me, cards = yield* Node.state<readonly number[]>([1, 2, 3]), fanned = yield* Node.state(0)
    yield* Node.connect(Player.of(id).told(Play), ({ card }) => cards.update(all => all.filter(it => it !== card)))
    yield* Node.process(Effect.flatMap(Input.read(Cards), ({ Fan }) => fanned.update(n => n + Fan)))
    return { id, cards: cards.get, fanned: fanned.get }
  })
}) {}
class Table extends Node.Service<Table>()("Table", {
  make: Effect.gen(function*() {
    const cleared = yield* Node.state(0), hands = yield* Player.each("Hands", Hand)
    yield* Node.connect(Player.anyone.pressed(Cards.Clear), () => cleared.update(n => n + 1))
    return { cleared: cleared.get, hands: hands.all }
  })
}) {}
const TableGame = Node.simulation(Table, { input: [Cards], accepts: [Play], authority: "server" })

class Mirror extends Node.Service<Mirror>()("Mirror", {
  make: () => Input.map(Cards, ({ Fan }) => Effect.succeed({ Fan: -Fan }))
}) {}
class Place extends Node.Service<Place>()("Place", {
  make: Effect.fnUntraced(function*({ mirrored = false }: { readonly mirrored?: boolean }) {
    const table = yield* Session.add("Table", TableGame, { at: Session.room("table") })
    if (mirrored) yield* Seat.each("Mirror", Mirror, { in: table })
    return { table }
  })
}) {}
const PlaceView = Browser.node(Place, h => h.div(
  h.button.attr("id", "play").on("click", new Play({ card: 2 })).children("Play"),
  h.button.attr("id", "clear").on("click", Cards.Clear).children("Clear")
))

/** A page at the table for player "1", and the room, which runs only when the test says so. */
const seated = (props: { readonly mirrored?: boolean } = {}) => Effect.gen(function*() {
  const host = yield* openHost(many(TableGame, { room: "table", seats: 2 }), {})
  const packets: string[] = []
  const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
    connect: () => Effect.gen(function*() {
      const [here, there] = yield* Transport.pair({ capacity: 512 })
      yield* host.meet("1", there)
      return { ...here, send: packet => Effect.andThen(Effect.sync(() => void packets.push(String(packet))), here.send(packet)) }
    })
  }))
  const story = yield* Effect.provide(Story.run(PlaceView, { props }), [layer, Input.layer(CardsKeys)])
  const settle = Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow, { discard: true })
  const play = (ticks: number) => Effect.forEach(Array.from({ length: ticks }), () => Effect.gen(function*() {
    yield* story.tick()
    yield* settle
    yield* Effect.orDie(host.advance())
    yield* settle
  }), { discard: true })
  yield* play(10)
  expect(yield* story.read(place => place.table.mine)).toMatchObject([{ seat: 0, player: { id: "1" } }])
  const hands = () => host.session.confirmed.game.read(table => Effect.flatMap(table.hands, Effect.forEach(({ id, cards, fanned }) =>
    Effect.map(Effect.all([cards, fanned]), ([cards, fanned]) => ({ id: String(id), cards, fanned })))))
  return { host, story, play, hands, packets }
})

describe("what somebody does on a page in a room of a game with server authority", () => {
  it.live("tells a message to their own hand, and to nobody else's", () => Effect.gen(function*() {
    const { story, play, hands } = yield* seated()
    yield* story.click(Place, new Play({ card: 2 }))
    yield* play(8)
    expect(hands()).toEqual([{ id: "0", cards: [1, 2, 3], fanned: 0 }, { id: "1", cards: [1, 3], fanned: 0 }])
  }))

  it.live("sends no message that the game does not take", () => Effect.gen(function*() {
    const { story, play, packets } = yield* seated()
    yield* story.click(Place, new Whisper({ text: "a secret" }))
    yield* story.click(Place, new Play({ card: 2 }))
    yield* play(8)
    expect(packets.join()).toContain(Play.tag)
    expect(packets.join()).not.toMatch(/Whisper|a secret/)
  }))

  it.live("does not lose a click while the page waits for its room, nor count it twice", () => Effect.gen(function*() {
    const { host, story, play } = yield* seated()
    // The room stands still, so the page comes to the last tick that it may run ahead and holds there.
    const { predicted } = Option.getOrThrow(yield* story.read(place => place.table.progress))
    yield* story.tick(40)
    const held = Option.getOrThrow(yield* story.read(place => place.table.progress)).predicted
    expect(held).toBeLessThan(predicted + 40)
    yield* story.click(Place, Cards.Clear)
    yield* story.tick(3)
    expect(Option.getOrThrow(yield* story.read(place => place.table.progress)).predicted).toBe(held)
    yield* play(60)
    expect(host.session.confirmed.game.read(table => table.cleared)).toBe(1)
  }))

  it.live("counts each notch of a wheel once however long the page waits", () => Effect.gen(function*() {
    const { story, play, hands } = yield* seated()
    yield* story.hold(0, Cards.Fan, 1)
    yield* story.tick(9)
    yield* story.hold(0, Cards.Fan, 0)
    yield* play(40)
    expect(hands()[1]!.fanned).toBe(9)
  }))

  it.live("sends what they do as the page maps it", () => Effect.gen(function*() {
    const { story, play, hands } = yield* seated({ mirrored: true })
    yield* story.hold(0, Cards.Fan, 1)
    yield* play(5)
    yield* story.hold(0, Cards.Fan, 0)
    yield* play(20)
    expect(hands()[1]!.fanned).toBe(-5)
  }))
})
