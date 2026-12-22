/** The old-runtime Landing scene, kept for the suites that still test the old presentation. Phase 6 deletes it. */
import { Effect, Schema } from "effect"
import { Event, Scene, Tick } from "arcadekit"
import { World } from "arcadekit/ecs"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"

export class Landed extends Event.make("Landed", { ticks: Schema.Int }) {}

export const settings = Physics2D.define({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
const ball = Body.dynamic({ shape: Shape.circle(0.25), ccd: true })
const gate = Body.fixed({ shape: Shape.box(2, 0.2), sensor: true })
const floor = Body.fixed({ shape: Shape.box(12, 0.5) })

export const landing = Effect.gen(function*() {
  const physics = yield* Physics2D.Engine
  const scene = Scene.define({
    name: "Landing", clock: Tick.fixed(60), world: World.define(physics),
    model: Schema.Struct({ crossed: Schema.Boolean, landed: Schema.Boolean }),
    messages: [Physics2D.Contact], events: [Landed]
  }).logic({
    init({ world }) {
      world.spawn(Body.prefab, Body.at(floor, { x: 0, y: -0.25 }))
      world.spawn(Body.prefab, Body.at(gate, { x: 0, y: 2.5 }))
      world.spawn(Body.prefab, Body.at(ball, { x: 0, y: 5 }))
      return { crossed: false, landed: false }
    },
    update: {
      Contact($, { phase, sensor }) {
        if (phase !== "begin") return $.model
        return sensor ? $.evolve({ crossed: true }) : $.evolve({ landed: true }).emit(new Landed({ ticks: $.tick }))
      }
    }
  })
  return { scene, physics }
})
