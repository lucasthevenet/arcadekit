import { Schema } from "effect"
import { Browser, Event, Input, Scene } from "../../api/index.ts"
import { Ui } from "../controls.ts"

export class Done extends Event.make("Done") {}

/** Rebinding screen, stacked on whatever selected it. It rebinds the seat that opened it. */
export const Settings = Scene.local({
  name: "Settings",
  model: Schema.Struct({ row: Schema.Int }),
  events: [Done],
  input: Ui,
  captures: "all"
})

export const SettingsLogic = Settings.logic({
  uses: [Input.Bindings],
  init: () => ({ row: 0 }),
  press: {
    up: $ => $.evolve({ row: i => Math.max(0, i - 1) }),
    down: $ => $.evolve({ row: i => Math.min($.get(Input.Bindings).actions.length - 1, i + 1) }),
    confirm: $ => {
      const action = $.get(Input.Bindings).actions[$.model.row]
      return action ? $.send(Input.Bindings, new Input.Listen({ seat: $.seat, action: action.id })) : $
    },
    back: $ => $.emit(new Done())
  }
})

export const SettingsView = Browser.scene(SettingsLogic).make({
  view: (h, model) => {
    const { actions, label, listening } = h.get(Input.Bindings)
    return h.table(h.tbody(...actions.map((action, i) => h.tr.key(action.id).children(
      h.th(i === model.row ? `▸ ${action.id}` : action.id),
      ...h.seats.map(({ seat }) => h.td.key(String(seat)).children(
        listening?.action === action.id && listening.seat === seat ? "Press a key…" : label(seat, action)))
    ))))
  }
})
