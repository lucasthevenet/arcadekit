import { Schema } from "effect"
import { Message, Scene, Session } from "arcadekit"

export const Mill = Scene.simulation({
  name: "LanternHill", model: Schema.Struct({ angle: Schema.Finite }),
  // The hillside is a scene of this machine, so it reads the rotor through this rather than owning it.
  shares: ({ model }) => model.angle
})
export const MillLogic = Mill.logic({
  init: () => ({ angle: 0 }),
  step: $ => $.evolve({ angle: angle => angle + $.dt * .7 })
})

export class Sunset extends Message.make("Sunset") {}
export class Zoom extends Message.make("Zoom", { input: { distance: Schema.Finite } }) {}

/**
 * The lighting controls. They only change what the renderer does, so they belong to this machine and not to the
 * mill: a local scene holds them and owns the session the mill runs in.
 */
export const Hillside = Scene.local({
  name: "Hillside",
  model: Schema.Struct({ night: Schema.Boolean, distance: Schema.Finite }),
  messages: [Sunset, Zoom]
})
export const HillsideLogic = Hillside.logic({
  uses: [Scene.optional(Mill)],
  children: () => ({ mill: Session.local(MillLogic) }),
  init: () => ({ night: false, distance: 8 }),
  update: {
    Sunset: $ => $.evolve({ night: n => !n }),
    Zoom: ($, { distance }) => $.evolve({ distance })
  }
})
