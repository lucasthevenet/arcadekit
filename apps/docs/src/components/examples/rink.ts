import { Schema } from "effect"
import { Input, Scene } from "arcadekit"

export const Pad = Input.actions("Rink", {
  Steer: Input.axis([Input.keys("ArrowLeft", "ArrowRight")])
})

export const Rink = Scene.simulation({
  name: "Rink",
  input: { Steer: Pad.Steer },
  model: Schema.Struct({ x: Schema.Finite })
})

export const RinkLogic = Rink.logic({
  init: () => ({ x: 160 }),
  step: $ => $.evolve({
    x: x => Math.max(8, Math.min(312, x + $.input.Steer * 120 * $.dt))
  })
})
