import { Schema } from "effect"
import { Event, Scene } from "../../api/index.ts"
import { Helm } from "../boat/Helm.ts"

export class Go extends Event.make("Go") {}

export class Countdown extends Scene.Simulation<Countdown>()("Countdown", {
  model: { ticks: Schema.Int },
  shares: ["ticks"],
  events: [Go]
}) {}

export const CountdownLive = Countdown.compose({ captures: [Helm] }).logic({
  init: () => ({ ticks: 180 }),
  step: $ => {
    const next = $.evolve({ ticks: n => n - 1 })
    return $.model.ticks > 1 ? next : next.emit(new Go())
  }
})
