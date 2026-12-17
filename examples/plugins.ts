import { Schema } from "effect"
import { Scene, Tick } from "arcadekit"
import { Phase, Resource, System } from "arcadekit/ecs"
import { Scalar } from "arcadekit/math"
import { Plugin } from "arcadekit/plugins"

export const Wind = Resource.make("Wind", Schema.Finite, () => 0)
export const Height = Resource.make("Height", Schema.Finite, () => 140)
const capabilities = ["headless", "replay", "rollback"] as const

export function breeze(strength: number) {
  return Plugin.define({
    id: "weather", version: 1, config: { strength }, capabilities,
    resources: [Wind], systems: [
      System.define("Breeze", { phase: Phase.intent, write: { wind: Wind } }).make(({ resources, tick }) => {
        resources.wind = strength * Scalar.sin(tick / 46)
      })
    ]
  })
}
export const Kite = Plugin.define({
  id: "kite", version: 2, requires: { weather: 1 }, owns: ["altitude"], capabilities,
  resources: [Height], systems: [
    System.define("Sail", { phase: Phase.motion, read: { wind: Wind }, write: { height: Height } }).make(({ resources }) => {
      resources.height += (155 - resources.height) * .045 - resources.wind
    })
  ]
})
export function festival(strength: number) {
  const plan = Plugin.assemble([Kite, breeze(strength)], { require: ["replay"] })
  const scene = Scene.define({ name: "Festival", clock: Tick.fixed(60), model: Schema.Struct({}), world: plan.world })
    .logic({ init: () => ({}) })
  return { plan, scene }
}
