import { Schema } from "effect"
import { Browser, Event, Message, Scene } from "../../api/index.ts"
import { Settings, SettingsLogic, SettingsView } from "../settings/settings.ts"
import { Ui } from "../menu/controls.ts"

const Item = Schema.Literals(["New race", "Settings", "Quit"])
const items = Item.literals

class Choose extends Message.make("Choose", { input: { item: Item } }) {}
export class NewRace extends Event.make("NewRace") {}
export class Quit extends Event.make("Quit") {}

export const Title = Scene.define({
  name: "Title", local: true,
  model: Schema.Struct({ cursor: Schema.Int, settings: Schema.Boolean }),
  messages: [Choose], events: [NewRace, Quit], input: Ui
})

export const TitleLogic = Title.logic({
  uses: [Title, Settings.optional],
  init: () => ({ cursor: 0, settings: false }),
  children: ({ model }) => [model.settings && SettingsLogic.of()],
  press: {
    up: $ => $.evolve({ cursor: n => (n + items.length - 1) % items.length }),
    down: $ => $.evolve({ cursor: n => (n + 1) % items.length }),
    confirm: $ => $.send(Title, new Choose({ item: items[$.model.cursor]! })),
    back: $ => $.emit(new Quit())
  },
  update: {
    Choose: ($, { item }) => {
      switch (item) {
        case "New race": return $.emit(new NewRace())
        case "Settings": return $.evolve({ settings: true })
        case "Quit": return $.emit(new Quit())
        default: return item satisfies never
      }
    }
  },
  on: { Settings: { Done: $ => $.evolve({ settings: false }) } }
})

export const TitleView = Browser.scene(TitleLogic).make({
  view: (h, model) => h.el("nav",
    h.el("h1", "Harbor Rush"),
    items.map((item, i) => h.el("button")
      .attr("aria-current", String(i === model.cursor)).on("click", new Choose({ item })).children(item)),
    h.place(SettingsView))
})
