/** What the types of `UI.cursor` and `h.item` refuse. A line under `@ts-expect-error` that starts to compile fails this. */
import { Effect, type Scope } from "effect"
import { Input, Node, Seat } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { UI } from "arcadekit/ui"

declare const element: Element
const runs = <A, E>(_: Effect.Effect<A, E, Scope.Scope>) => {}

class Menu extends Node.Service<Menu>()("Menu", {
  make: Effect.gen(function*() {
    const online = yield* Node.state(true)
    const all = ["play", "share", ["less", "more"]] as const
    const menu = yield* UI.cursor(Effect.map(online.get, on => all.filter(id => on || id !== "share")), { start: "more" })
    // @ts-expect-error it does not start at an item that it can never have
    void UI.cursor(["play", "quit"], { start: "leave" })
    yield* Node.connect(menu.chosen, ({ id, by }) => {
      const known: "play" | "share" | "less" | "more" = id, seat: Seat.Id = by
      return Effect.sync(() => void [known, seat])
    })
    return { menu }
  })
}) {}
const View = Browser.node(Menu, (h, { menu }) => h.div(
  h.button.attrs(h.item(menu, "share", { click: "go" })),
  // @ts-expect-error the menu has no such item
  h.button.attrs(h.item(menu, "quit"))
))
runs(Browser.run(View, element).pipe(Effect.provide(Input.layer(UI.DefaultKeys))))
// @ts-expect-error nothing would move the cursor
runs(Browser.run(View, element))
// @ts-expect-error a game has no cursor, because it belongs to the page
runs(Story.simulate(Node.simulation(Menu, { input: [UI.Keys] })))
