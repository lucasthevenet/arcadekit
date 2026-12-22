import { Schema } from "effect"
import { Event, Scene } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { App, ToTitle } from "./app-contract.ts"
import { System } from "./controls.ts"
import { Menu, MenuLogic, MenuView } from "./menu.ts"
import { Settings, SettingsLogic, SettingsView } from "./settings.ts"

class Resumed extends Event.make("Resumed", {}) {}

/**
 * The modal. It exists only while paused, and existing is what blocks gameplay input. It belongs to the seat that
 * paused: nobody else can choose an item, and anybody can press pause again.
 */
export const PauseMenu = Scene.local({
  name: "PauseMenu",
  model: Schema.Struct({ settings: Schema.Boolean }),
  events: [Resumed],
  captures: "all"
})

const PauseMenuLogic = PauseMenu.logic({
  uses: [App, Menu, Scene.optional(Settings)],
  children: ({ model }) => ({
    menu: Scene.child(MenuLogic, { props: { items: ["Resume", "Settings", "Quit race"] } }),
    settings: model.settings && Scene.child(SettingsLogic)
  }),
  init: () => ({ settings: false }),
  on: {
    Menu: {
      Chosen: ($, { item }) => {
        switch (item) {
          case "Settings":
            return $.set({ settings: true })
          case "Quit race":
            return $.send(App, new ToTitle())
          default:
            return $.emit(new Resumed())
        }
      }
    },
    Settings: { Done: $ => $.set({ settings: false }) }
  }
})

const PauseMenuView = Browser.scene(PauseMenuLogic).make({
  view: h =>
    h.div.attrs({ class: "pause", "data-open": "yes" }).children(
      h.children.menu(MenuView),
      h.children.settings(SettingsView)
    )
})

/** What Race's view places: a listener for every seat's shortcut, and the menu it opens. */
export const Pause = Scene.local({
  name: "Pause",
  model: Schema.Struct({ open: Schema.Boolean }),
  input: { pause: System.pause }
})

const PauseLogic = Pause.logic({
  uses: [Scene.optional(PauseMenu)],
  children: ({ model }) => ({ menu: model.open && Scene.child(PauseMenuLogic) }),
  init: () => ({ open: false }),
  press: { pause: $ => $.evolve({ open: open => !open }) },
  on: { PauseMenu: { Resumed: $ => $.set({ open: false }) } }
})

export const PauseView = Browser.scene(PauseLogic).make({
  view: h => h.div.attrs({ class: "pause-slot" }).children(h.children.menu(PauseMenuView))
})
