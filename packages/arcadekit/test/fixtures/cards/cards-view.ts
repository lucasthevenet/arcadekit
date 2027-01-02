/**
 * The page of High Card. With a `<meta name="card-server">` it sits at a table in a room and holds no rules at work: it draws
 * what the room shows it and sends the card its player lays. Without one the same screen runs the game for two people here.
 */
import { Effect, Fiber, Layer, Option } from "effect"
import { Input, Node, Player, Seat, Session, Tick } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { Transport } from "arcadekit/transport"
import { dealt } from "./cards.ts"
import { hz, Lay, room, TableView } from "./cards-contract.ts"
import { sorted } from "./cards-sorted.ts"

const endpoint = document.querySelector<HTMLMetaElement>('meta[name="card-server"]')?.content

/** The hand of whoever sits at one seat. */
class Hand extends Node.Service<Hand>()("Hand", {
  make: Effect.fnUntraced(function*({ view }: { readonly view: Effect.Effect<Option.Option<TableView>, never, Player.Me> }) {
    const { slot } = yield* Player.Me
    return { slot, view }
  })
}) {}
const HandView = Browser.node(Hand, Effect.fnUntraced(function*(h, { slot, view }) {
  const seen = Option.getOrUndefined(yield* view)
  const { cards, down } = seen?.owner ?? { cards: [], down: null }
  return h.section.attrs({ "aria-label": `Hand ${slot + 1}`, "data-slot": String(slot) }).children(
    h.p.class("down").children(down === null ? "Lay a card" : `You laid ${down}`),
    ...cards.map(card => h.button.key(String(card)).disabled(down !== null).on("click", new Lay({ card })).children(String(card)))
  )
}))

class Table extends Node.Service<Table>()("Table", {
  make: Effect.gen(function*() {
    const table = yield* endpoint === undefined
      ? Replica.add("Table", dealt, { at: Session.here(), present: [sorted] })
      : Replica.add("Table", TableView, { at: Session.room(room), present: [sorted] })
    yield* Seat.each("Hands", Hand, { in: table, props: () => ({ view: table.shown.own }) })
    return { link: table.link, seen: Effect.map(table.shown.first, Option.getOrUndefined) }
  })
}) {}
const TableScreen = Browser.node(Table, Effect.fnUntraced(function*(h, { link, seen }) {
  const now = yield* seen, { status } = yield* link
  if (!now) return h.p.attr("id", "status").children(status === "lost" ? "The table is gone" : "Finding a table")
  const { left, trick, seats } = now.shared
  return h.div(
    h.p.attr("id", "status").children(now.player ? `Player ${now.player.slot + 1}` : "Watching"),
    h.p.attr("id", "deck").children(`${left} in the deck`),
    h.p.attr("id", "trick").children(trick.length === 0 ? "No trick yet" : `Last trick ${trick.join(" and ")}`),
    h.ul(...seats.map(({ id, slot, cards, laid, won }) => h.li.key(id).attr("data-player", String(slot)).children(
      `Player ${slot + 1} holds ${cards}, ${laid ? "has laid a card" : "is thinking"}, won ${won}`
    ))),
    ...h.nodes(HandView)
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
