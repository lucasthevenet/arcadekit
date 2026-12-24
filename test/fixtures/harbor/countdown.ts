import { Schema } from "effect"
import { Message, Scene } from "arcadekit"
import { Sail } from "./controls.ts"

export class Go extends Message.make("Go", {}) {}

/** While it exists no control of `Sail` reaches a boat, wherever Race declares it. */
export const Countdown = Scene.simulation({
  name: "Countdown",
  model: Schema.Struct({ ticks: Schema.Int }),
  emits: [Go],
  captures: [Sail],
  shares: ({ model }) => Math.ceil(model.ticks / 60)
})

export const CountdownLogic = Countdown.logic({
  init: () => ({ ticks: 180 }),
  step: $ => {
    const next = $.evolve({ ticks: n => n - 1 })
    return $.model.ticks === 1 ? next.emit(new Go()) : next
  }
})
