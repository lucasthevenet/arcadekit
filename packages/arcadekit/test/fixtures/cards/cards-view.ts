/**
 * The page of High Card. With a `<meta name="card-server">` it sits at a table in a room and holds no rules at work: it draws
 * what the room shows it and sends the card its player lays. Without one the same screen runs the game for two people here.
 *
 * The nodes of this page follow the contracts of the game. What they make of them is all that a player sees.
 */
import { Effect, Fiber, Layer, Option } from "effect"
import { Input, Node, Seat, Session, Tick } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { Transport } from "arcadekit/transport"
import { CardGame, Felt, Hand, hz, Lay, room, TableView } from "./cards.ts"

const endpoint = document.querySelector<HTMLMetaElement>('meta[name="card-server"]')?.content

/** The hand of whoever sits at one seat, which is theirs, so they know what is in it. */
class Held extends Node.Service<Held>()("Held", {
  make: ({ slot, cards, down }: Node.Observed<typeof Hand>) => Effect.succeed({
    slot, cards: Effect.map(cards, Option.getOrElse(() => [])), down: Effect.map(down, Option.getOrNull)
  })
}) {}
const HeldView = Browser.node(Held, Effect.fnUntraced(function*(h, hand) {
  const slot = yield* hand.slot, down = yield* hand.down
  return h.section.attrs({ "aria-label": `Hand ${slot + 1}`, "data-slot": String(slot) }).children(
    h.p.class("down").children(down === null ? "Lay a card" : `You laid ${down}`),
    ...(yield* hand.cards).map(card =>
      h.button.key(String(card)).disabled(down !== null).on("click", new Lay({ card })).children(String(card)))
  )
}))

/** What everybody sees of a player. */
class Place extends Node.Service<Place>()("Place", { make: (hand: Node.Observed<typeof Hand>) => Effect.succeed(hand) }) {}
const PlaceView = Browser.node(Place, Effect.fnUntraced(function*(h, hand) {
  const slot = yield* hand.slot
  return h.li.attr("data-player", String(slot)).children(
    `Player ${slot + 1} holds ${yield* hand.count}, ${(yield* hand.laid) ? "has laid a card" : "is thinking"}, won ${yield* hand.won}`
  )
}))

class Middle extends Node.Service<Middle>()("Middle", { make: (felt: Node.Observed<typeof Felt>) => Effect.succeed(felt) }) {}
const MiddleView = Browser.node(Middle, Effect.fnUntraced(function*(h, { left, trick }) {
  const last = yield* trick
  return h.div(
    h.p.attr("id", "deck").children(`${yield* left} in the deck`),
    h.p.attr("id", "trick").children(last.length === 0 ? "No trick yet" : `Last trick ${last.join(" and ")}`)
  )
}))

class Table extends Node.Service<Table>()("Table", {
  make: Effect.gen(function*() {
    const table = yield* endpoint === undefined
      ? Replica.watch("Table", TableView, { game: CardGame })
      : Replica.watch("Table", TableView, { at: Session.room(room) })
    yield* Node.follow(Felt, Middle, { in: table })
    yield* Node.follow(Hand, Place, { in: table })
    yield* Seat.follow(Hand, Held, { in: table })
    return { link: table.link, mine: table.mine }
  })
}) {}
const TableScreen = Browser.node(Table, Effect.fnUntraced(function*(h, { link, mine }) {
  const { status } = yield* link, [me] = yield* mine
  if (status !== "live") return h.p.attr("id", "status").children(status === "lost" ? "The table is gone" : "Finding a table")
  return h.div(
    h.p.attr("id", "status").children(me ? `Player ${me.player.slot + 1}` : "Watching"),
    ...h.nodes(MiddleView), h.ul(...h.nodes(PlaceView)), ...h.nodes(HeldView)
  )
}))

const served = Layer.succeed(Session.Transport, {
  connect: () => {
    const url = new URL(endpoint!, location.href)
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
    return Transport.connect(url)
  }
})
const fiber = Effect.runFork(
  Effect.scoped(Browser.run(TableScreen, document.getElementById("cards")!, { clock: Tick.fixed(hz) })).pipe(
    Effect.provide([endpoint === undefined ? Input.layerSeats([{ controls: [] }, { controls: [] }]) : Input.layer(), served])
  )
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
