import { Effect, Schema } from "effect"
import { Bind, Browser, Controls, Event, Message, Player, Scene } from "../../api/index.ts"
import { Helm } from "../boat/Helm.ts"
import { Ui } from "../menu/Ui.ts"

export class SettingsClosed extends Event.make("SettingsClosed") {}
class Pressed extends Message.make("Pressed", { seat: Player.Seat, button: Bind.Button }) {}

const rebindable = [
  { label: "Boost", action: Helm.boost },
  { label: "Inventory", action: Helm.inventory }
]

/** Modal. Each seat rebinds its own controls by choosing one and pressing a button. */
export class Settings extends Scene.Local<Settings>()("Settings", {
  model: { cursor: Schema.Int, listening: Schema.NullOr(Player.Seat) },
  messages: [Pressed],
  events: [SettingsClosed]
}) {}

export const SettingsLive = Settings.compose({
  uses: [Scene.many(Ui), Controls.Bindings],
  captures: "all"
}).logic({
  init: () => ({ cursor: 0, listening: null }),
  on: {
    Ui: {
      up: $ => $.evolve({ cursor: n => Math.max(0, n - 1) }),
      down: $ => $.evolve({ cursor: n => Math.min(rebindable.length - 1, n + 1) }),
      confirm: $ => {
        const seat = $.from
        return $.evolve({ listening: seat }).run(Controls.Bindings.use(bindings =>
          Effect.map(bindings.nextButton(seat), button => new Pressed({ seat, button }))))
      },
      back: $ => $.emit(new SettingsClosed())
    }
  },
  update: {
    Pressed: ($, { seat, button }) => {
      const { action } = rebindable[$.model.cursor]!
      return $.evolve({ listening: null }).run(Controls.Bindings.use(bindings => bindings.rebind(seat, action, button)))
    }
  }
})

export const SettingsScreen = Browser.view(SettingsLive, (h, { cursor, listening }) =>
  h.dialog.attr("open", "").children(
    rebindable.map(({ label }, i) => h.p.key(label).class(i === cursor ? "selected" : "").children(label)),
    listening !== null && h.p.children(`Player ${listening + 1}: press a button`)
  ))
