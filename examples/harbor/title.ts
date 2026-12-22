import { Schema } from "effect"
import { Scene } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { App, NewRace, Quit } from "./app-contract.ts"
import { Menu, MenuLogic, MenuView } from "./menu.ts"
import { Settings, SettingsLogic, SettingsView } from "./settings.ts"

export const Title = Scene.local({
  name: "Title",
  props: Schema.Struct({ lastWinner: Schema.NullOr(Schema.String) }),
  model: Schema.Struct({ settings: Schema.Boolean })
})

export const TitleLogic = Title.logic({
  // Whoever quit the last race opened this screen. Everyone may use it.
  owner: "shared",
  uses: [App, Menu, Scene.optional(Settings)],
  children: ({ model }) => ({
    menu: Scene.child(MenuLogic, { props: { items: ["New race", "Settings", "Quit"] } }),
    settings: model.settings && Scene.child(SettingsLogic)
  }),
  init: () => ({ settings: false }),
  on: {
    Menu: {
      Chosen: ($, { item }) => {
        switch (item) {
          case "New race":
            return $.send(App, new NewRace({ seats: 2, room: null }))
          case "Settings":
            return $.set({ settings: true })
          default:
            return $.send(App, new Quit())
        }
      }
    },
    Settings: { Done: $ => $.set({ settings: false }) }
  }
})

export const TitleView = Browser.scene(TitleLogic).make({
  view: h =>
    h.main.attrs({ class: "title" }).children(
      h.h1("Harbor Rush"),
      h.props.lastWinner !== null && h.p.attrs({ class: "winner" }).children(`${h.props.lastWinner} won`),
      h.children.menu(MenuView),
      h.children.settings(SettingsView)
    )
})
