import { Schema } from "effect"
import { Actions, Event, Scene } from "arcadekit"
import { Screen } from "arcadekit/browser"
import { Ui } from "./controls.ts"

export class Done extends Event.make("Done", {}) {}

/** Rebinding screen, stacked on whatever selected it. It rebinds the seat that opened it. */
export const Settings = Scene.local({
  name: "Settings",
  model: Schema.Struct({ row: Schema.Int }),
  events: [Done],
  input: Ui,
  captures: "all"
})

export const SettingsLogic = Settings.logic({
  uses: [Actions.Bindings],
  init: () => ({ row: 0 }),
  press: {
    up: $ => $.evolve({ row: i => Math.max(0, i - 1) }),
    down: $ => $.evolve({ row: i => Math.min($.get(Actions.Bindings).actions.length - 1, i + 1) }),
    confirm: $ => {
      const action = $.get(Actions.Bindings).actions[$.model.row]
      return action ? $.send(Actions.Bindings, new Actions.Listen({ seat: $.seat, action: action.id })) : $
    },
    back: $ => $.emit(new Done())
  }
})

export const SettingsView = Screen.scene(SettingsLogic).make({
  view: (h, model) => {
    const { actions, label, listening } = h.get(Actions.Bindings)
    return h.table.attrs({ class: "settings" }).children(
      h.tbody(...actions.map((action, i) =>
        h.tr.key(action.id).attrs({ "data-action": action.id, "data-at": i === model.row ? "on" : "off" }).children(
          h.th(i === model.row ? `> ${action.id}` : action.id),
          ...h.seats.map(({ seat }) =>
            h.td.key(String(seat)).attrs({ "data-seat": String(seat) }).children(
              listening?.action === action.id && listening.seat === seat ? "Press a key..." : label(seat, action)
            ))
        )))
    )
  }
})
