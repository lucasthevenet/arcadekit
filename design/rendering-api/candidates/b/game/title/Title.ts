import { Schema } from "effect"
import { Browser, Event, Scene } from "../../api/index.ts"
import { MenuLive, MenuScreen } from "../menu/Menu.ts"
import { SettingsLive, SettingsScreen } from "../settings/Settings.ts"

export class RaceRequested extends Event.make("RaceRequested", { online: Schema.Boolean }) {}

export class Title extends Scene.Local<Title>()("Title", {
  model: { settings: Schema.Boolean, quit: Schema.Boolean },
  events: [RaceRequested]
}) {}

export const TitleLive = Title.compose({
  children: ({ model }) => ({
    menu: Scene.child(MenuLive, { props: { items: ["New race", "Online race", "Settings", "Quit"] } }),
    settings: model.settings && Scene.child(SettingsLive)
  })
}).logic({
  init: () => ({ settings: false, quit: false }),
  on: {
    Menu: {
      Chosen: ($, { item }) => {
        if (item === "Settings") return $.evolve({ settings: true })
        if (item === "Quit") return $.evolve({ quit: true })
        return $.emit(new RaceRequested({ online: item === "Online race" }))
      }
    },
    Settings: { SettingsClosed: $ => $.evolve({ settings: false }) }
  }
})

export const TitleScreen = Browser.view(TitleLive, (h, { quit }) =>
  h.main.children(
    h.h1.children(quit ? "See you at the harbor" : "Harbor Rush"),
    !quit && h.place(MenuScreen),
    h.place(SettingsScreen)
  ))
