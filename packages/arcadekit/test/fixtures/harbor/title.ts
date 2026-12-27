import { Effect } from "effect"
import { Node, Seat } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { App } from "./contracts.ts"
import { Menu, MenuView } from "./menu.ts"
import { Settings, SettingsView } from "./settings.ts"

/** The first screen. Everybody at this machine may use it. */
export class Title extends Node.Service<Title>()("Title", {
  make: Effect.fnUntraced(function*({ winner }: { readonly winner: string | null }) {
    const menu = yield* Menu.add("Menu", { items: ["New race", "Settings", "Quit"] })
    const settings = yield* Seat.group("Settings", Settings)
    yield* Node.connect(menu.chosen, Effect.fnUntraced(function*({ item, seat }) {
      const app = yield* App
      switch (item) {
        case "New race":
          return yield* app.newRace((yield* Seat.all).length)
        case "Settings":
          return void (yield* settings.spawn(seat))
        default:
          return yield* app.quit
      }
    }))
    return { winner }
  })
}) {}

export const TitleView = Browser.node(Title, (h, { winner }) =>
  h.main.attrs({ class: "title" }).children(
    h.h1("Harbor Rush"),
    winner !== null && h.p.attrs({ class: "winner" }).children(`${winner} won`),
    ...h.nodes(MenuView, SettingsView)
  ))
