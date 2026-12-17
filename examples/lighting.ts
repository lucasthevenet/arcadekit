import { Schema } from "effect"
import { Scene, Tick } from "arcadekit"

export const Mill = Scene.define({
  name: "LanternHill", clock: Tick.fixed(60), model: Schema.Struct({ angle: Schema.Finite })
}).logic({
  init: () => ({ angle: 0 }),
  step: $ => $.evolve({ angle: angle => angle + $.dt * .7 })
})
