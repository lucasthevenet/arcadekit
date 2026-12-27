import { Effect } from "effect"
import { Node, Seat } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { App } from "./contracts.ts"
import { System } from "./controls.ts"
import { Menu, MenuView } from "./menu.ts"
import { Settings, SettingsView } from "./settings.ts"

/**
 * The menu in front of the race. It exists only while paused, and existing is what holds back what everybody does. It is
 * in the branch of the seat that paused: nobody else can choose an item, and anybody can press pause again.
 */
export class PauseMenu extends Node.Service<PauseMenu>()("PauseMenu", {
  make: Effect.gen(function*() {
    const { id: seat } = yield* Seat.Me
    yield* Seat.anyone.capture("all")
    const menu = yield* Menu.add("Menu", { items: ["Resume", "Settings", "Quit race"], only: seat })
    const settings = yield* Node.group("Settings", Settings)
    yield* Node.connect(menu.chosen, Effect.fnUntraced(function*({ item }) {
      switch (item) {
        case "Settings":
          return void (yield* settings.spawn())
        case "Quit race":
          return yield* (yield* App).toTitle(null)
        default:
          return yield* Node.free
      }
    }))
    return { seat }
  })
}) {}

const PauseMenuView = Browser.node(PauseMenu, h =>
  h.div.attrs({ class: "pause", "data-open": "yes" }).children(...h.nodes(MenuView, SettingsView)))

/** Hears the shortcut of every seat and opens the menu. */
export class Pause extends Node.Service<Pause>()("Pause", {
  make: Effect.fnUntraced(function*() {
    const menu = yield* Seat.group("Menu", PauseMenu)
    yield* Node.connect(Seat.anyone.pressed(System.Pause), Effect.fnUntraced(function*({ by }) {
      if ((yield* menu.all).length > 0) yield* menu.free()
      else yield* menu.spawn(by)
    }))
  })
}) {}

export const PauseView = Browser.node(Pause, h => h.div.attrs({ class: "pause-slot" }).children(...h.nodes(PauseMenuView)))
