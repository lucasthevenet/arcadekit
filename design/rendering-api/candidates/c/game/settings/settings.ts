import { Schema } from "effect"
import { Browser, Event, Input, Scene } from "../../api/index.ts"
import { Drive } from "../boat/contract.ts"
import { Ui } from "../menu/controls.ts"

const rebindable = [Drive.steer, Drive.throttle, Drive.boost, Drive.inventory] as const

export class Done extends Event.make("Done") {}

export const Settings = Scene.define({
  name: "Settings", local: true,
  model: Schema.Struct({ cursor: Schema.Int }),
  events: [Done], input: Ui
})

/** Whoever presses confirm rebinds the control for their own seat. */
export const SettingsLogic = Settings.logic({
  uses: [Input.Bindings],
  init: () => ({ cursor: 0 }),
  captures: true,
  press: {
    up: $ => $.evolve({ cursor: n => Math.max(0, n - 1) }),
    down: $ => $.evolve({ cursor: n => Math.min(rebindable.length - 1, n + 1) }),
    confirm: $ => $.send(Input.Bindings, new Input.Rebind({ control: rebindable[$.model.cursor]!.id, player: $.player })),
    back: $ => $.emit(new Done())
  }
})

export const SettingsView = Browser.scene(SettingsLogic).make({
  view: (h, model) => {
    const bindings = h.read(Input.Bindings)
    return h.el("dialog", h.el("h2", "Settings"), rebindable.map((control, row) =>
      h.el("p").attr("aria-current", String(row === model.cursor)).children(control.id, h.seats.map(seat =>
        bindings.listening?.control === control.id && bindings.listening.player === seat
          ? " Press a key" : ` ${Input.label(bindings, control, seat)}`))))
  }
})
