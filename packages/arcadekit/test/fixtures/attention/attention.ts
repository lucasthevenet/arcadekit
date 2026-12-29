/** A pause menu that opens when the player leaves, over a match that counts its ticks. */
import { Effect } from "effect"
import { Node, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"

class Count extends Node.Service<Count>()("Count", {
  make: Effect.gen(function*() {
    const ticks = yield* Node.state(0)
    yield* Node.process(ticks.update(n => n + 1))
    return { ticks: ticks.get }
  })
}) {}
export const CountGame = Node.simulation(Count)

/** What the page knows as of its last tick, for a test to compare with what the browser did. */
export const seen = { tick: 0, match: 0, away: 0, menus: 0, visible: true, focused: true, paused: undefined as string | undefined }

class Menu extends Node.Service<Menu>()("Menu", { make: Seat.anyone.capture("all") }) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fn(function*({ room }: { readonly room: boolean }) {
    const menus = yield* Node.group("Menu", Menu)
    const paused = Effect.map(menus.all, open => open.length > 0)
    const match = yield* Session.add("Match", CountGame, { at: room ? Session.room("harbor") : Session.here(), frozen: paused })
    yield* Node.connect(Browser.away, () => Effect.gen(function*() {
      seen.away++
      localStorage.setItem("saved", String(yield* match.tick))
      if (!(yield* paused)) yield* menus.spawn()
    }))
    yield* Node.process(Effect.gen(function*() {
      Object.assign(seen, {
        tick: yield* Node.tick, match: yield* match.tick, menus: (yield* menus.all).length,
        visible: yield* Browser.visible, focused: yield* Browser.focused, paused: (yield* match.link).paused?.by
      })
    }))
  })
}) {}

const MenuView = Browser.node(Menu, h => h.button.on("click", Node.free).children("Go on"))
export const PageView = Browser.node(Page, h => h.div(...h.nodes(MenuView)))
