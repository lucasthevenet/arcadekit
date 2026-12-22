import { Schema } from "effect"
import { Browser, Event, Input, Scene } from "../../api/index.ts"
import { Game, Leave } from "../app/contract.ts"
import { Settings, SettingsLogic, SettingsView } from "../settings/settings.ts"
import { Ui } from "../menu/controls.ts"

export const System = Input.controls("System", {
  pause: Input.button([Input.key("Escape"), Input.pad("Start")], { global: true })
})

const Item = Schema.Literals(["Resume", "Settings", "Leave race"])
const items = Item.literals

class Resumed extends Event.make("Resumed") {}

const Menu = Scene.define({
  name: "PauseMenu", local: true,
  model: Schema.Struct({ cursor: Schema.Int, settings: Schema.Boolean }),
  events: [Resumed], input: Ui
})

const MenuLogic = Menu.logic({
  uses: [Game, Settings.optional],
  init: () => ({ cursor: 0, settings: false }),
  children: ({ model }) => [model.settings && SettingsLogic.of()],
  captures: true,
  press: {
    up: $ => $.evolve({ cursor: n => (n + items.length - 1) % items.length }),
    down: $ => $.evolve({ cursor: n => (n + 1) % items.length }),
    back: $ => $.emit(new Resumed()),
    confirm: $ => {
      const item = items[$.model.cursor]!
      switch (item) {
        case "Resume": return $.emit(new Resumed())
        case "Settings": return $.evolve({ settings: true })
        case "Leave race": return $.send(Game, new Leave())
        default: return item satisfies never
      }
    }
  },
  on: { Settings: { Done: $ => $.evolve({ settings: false }) } }
})

const MenuView = Browser.scene(MenuLogic).make({
  view: (h, model) => h.el("dialog",
    items.map((item, i) => h.el("p").attr("aria-current", String(i === model.cursor)).children(item)),
    h.place(SettingsView))
})

/** Always there during a race, and invisible until any player pauses. */
export const Pause = Scene.define({
  name: "Pause", local: true, model: Schema.Struct({ open: Schema.Boolean }), input: System
})

const PauseLogic = Pause.logic({
  uses: [Menu.optional],
  init: () => ({ open: false }),
  children: ({ model }) => [model.open && MenuLogic.of()],
  press: { pause: $ => $.evolve({ open: open => !open }) },
  on: { PauseMenu: { Resumed: $ => $.set({ open: false }) } }
})

export const PauseView = Browser.scene(PauseLogic).make({ view: h => h.el("div", h.place(MenuView)) })
