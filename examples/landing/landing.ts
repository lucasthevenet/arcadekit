import { Effect, Schema } from "effect"
import { Scene, Tick } from "arcadekit"
import { World } from "arcadekit/ecs"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"

export const settings = Physics2D.define({ gravity: { x: 0, y: -9.81 }, substeps: 2, events: true })
const ball = Body.dynamic({ shape: Shape.circle(0.25), ccd: true })
const gate = Body.fixed({ shape: Shape.box(2, 0.2), sensor: true })
const floor = Body.fixed({ shape: Shape.box(12, 0.5) })

export const landing = Effect.gen(function*() {
  const physics = yield* Physics2D.Engine
  const scene = Scene.define({
    name: "Landing", clock: Tick.fixed(60), world: World.define(physics),
    model: Schema.Struct({ crossed: Schema.Boolean, landed: Schema.Boolean }),
    events: [Physics2D.Contact]
  }).logic({
    init({ world }) {
      world.spawn(Body.prefab, Body.at(floor, { x: 0, y: -0.25 }))
      world.spawn(Body.prefab, Body.at(gate, { x: 0, y: 2.5 }))
      world.spawn(Body.prefab, Body.at(ball, { x: 0, y: 5 }))
      return { crossed: false, landed: false }
    },
    update: {
      Contact({ model }, { phase, sensor }) {
        if (phase !== "begin") return model
        return sensor ? { ...model, crossed: true } : { ...model, landed: true }
      }
    }
  })
  return { scene, physics }
})
