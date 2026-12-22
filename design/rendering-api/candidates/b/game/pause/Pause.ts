import { Schema } from "effect"
import { Browser, Event, Scene } from "../../api/index.ts"
import { MenuLive, MenuScreen } from "../menu/Menu.ts"
import { SettingsLive, SettingsScreen } from "../settings/Settings.ts"

export class Resumed extends Event.make("Resumed") {}
export class Abandoned extends Event.make("Abandoned") {}

export class Pause extends Scene.Local<Pause>()("Pause", {
  model: { settings: Schema.Boolean },
  events: [Resumed, Abandoned]
}) {}

export const PauseLive = Pause.compose({
  captures: "all",
  children: ({ model }) => ({
    menu: Scene.child(MenuLive, { props: { items: ["Resume", "Settings", "Leave race"] } }),
    settings: model.settings && Scene.child(SettingsLive)
  })
}).logic({
  init: () => ({ settings: false }),
  on: {
    Menu: {
      Chosen: ($, { item }) => item === "Settings" ? $.evolve({ settings: true })
        : $.emit(item === "Resume" ? new Resumed() : new Abandoned()),
      Dismissed: $ => $.emit(new Resumed())
    },
    Settings: { SettingsClosed: $ => $.evolve({ settings: false }) }
  }
})

export const PauseScreen = Browser.view(PauseLive, h =>
  h.dialog.attr("open", "").children(h.place(MenuScreen), h.place(SettingsScreen)))
