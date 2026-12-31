/** Two people at one screen play cards: each half shows the hand of its own player, and what is between them neither. */
import { expect, it, vi } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { userEvent } from "vitest/browser"
import { Input, Known, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"

const Pad = Input.actions("Pad", { Draw: Input.button() })
const keys = (code: string) => ({ controls: [Input.bind(Pad, { Draw: [Input.key(code)] })] as const })

class Hand extends Node.Service<Hand>()("Hand", {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me, cards = yield* Node.state("" as string, { known: Known.owner })
    yield* Node.connect(Input.pressed(Pad.Draw), () => Known.wait(cards.update(cards => cards + (slot === 0 ? "a" : "b"))))
    return { cards: cards.get }
  })
}) {}
class Table extends Node.Service<Table>()("Table", { make: Effect.asVoid(Player.each("Hands", Hand)) }) {}
const Cards = Node.simulation(Table, { input: [Pad], authority: "server" })

const HandView = Browser.node(Hand, Effect.fnUntraced(function*(h, hand) {
  const cards = yield* Effect.catchTag(hand.cards, "Unknown", () => Effect.succeed("?"))
  return h.li(`${cards} sure ${h.confirmed(hand => hand.cards) ?? "?"}`)
}))
const TableView = Browser.node(Table, h => h.div(h.ul(...h.nodes(HandView)), h.button.on("click", Pad.Draw).children("Draw")))

class Half extends Node.Service<Half>()("Half", {
  make: Effect.fnUntraced(function*({ match }: { readonly match: Session.MatchOf<typeof Cards> }) {
    const { id } = yield* Seat.Me
    return { id, match }
  })
}) {}
const HalfView = Browser.node(Half, (h, { id, match }) => h.section.attr("id", `seat${id}`).children(h.session(match, TableView)))
class Couch extends Node.Service<Couch>()("Couch", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Cards", Cards)
    yield* Seat.each("Halves", Half, { in: match, props: () => ({ match }) })
    return { match }
  })
}) {}
const CouchView = Browser.node(Couch, (h, { match }) => h.div(...h.nodes(HalfView), h.section.attr("id", "between").children(h.session(match, TableView))))

const input = Input.layerSeats([keys("KeyA"), keys("KeyB")]).pipe(Layer.provide(KeyValueStore.layerMemory))

it.live("shows each half of the screen the hand of its own player", () => Effect.gen(function*() {
  const element = yield* Effect.acquireRelease(Effect.sync(() => {
    const made = document.createElement("div")
    document.body.append(made)
    return made
  }), made => Effect.sync(() => made.remove()))
  yield* Effect.forkScoped(Browser.run(CouchView, element).pipe(Effect.provide(input)))
  const hands = (at: string) => [...element.querySelectorAll(`${at} li`)].map(it => it.textContent)
  const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 10 }))
  yield* until(() => expect(hands("#seat1")).toHaveLength(2))
  const click = (at: string) => Effect.promise(() => userEvent.click(element.querySelector(`${at} button`)!))
  // The button is part of the table, which is nobody's. So a click on it is of the seat whose half it is in.
  yield* click("#seat1")
  yield* until(() => expect(hands("#seat1")).toEqual(["? sure ?", "b sure b"]))
  yield* click("#seat0")
  yield* click("#seat1")
  yield* until(() => expect(hands("#seat1")).toEqual(["? sure ?", "bb sure bb"]))
  yield* until(() => expect(hands("#seat0")).toEqual(["a sure a", "? sure ?"]))
  expect(hands("#between")).toEqual(["? sure ?", "? sure ?"])
}))
