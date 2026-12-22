/**
 * One ball, one sensor gate and one floor: the smallest physics scene there is.
 *
 * The world belongs to the simulation, so it is checkpointed, rolled back and replayed with the model beside it,
 * and the solver's own `Contact` message reaches `update` like any other.
 */
import { Schema } from "effect"
import { Event, Scene } from "arcadekit"
import { World } from "arcadekit/ecs"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"

export class Landed extends Event.make("Landed", { ticks: Schema.Int }) {}

export const settings = Physics2D.define({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
const ball = Body.dynamic({ shape: Shape.circle(0.25), ccd: true })
const gate = Body.fixed({ shape: Shape.box(2, 0.2), sensor: true })
const floor = Body.fixed({ shape: Shape.box(12, 0.5) })

/** The scene needs the engine's components, so it is built where the engine is. */
export const landing = (physics: Physics2D.Integration) => {
  const Landing = Scene.simulation({
    name: "Landing",
    world: World.define(physics),
    model: Schema.Struct({ crossed: Schema.Boolean, landed: Schema.Boolean }),
    messages: [Physics2D.Contact],
    events: [Landed],
    shares: ({ model }) => model
  })
  const LandingLogic = Landing.logic({
    init: $ => {
      $.world.spawn(Body.prefab, Body.at(floor, { x: 0, y: -0.25 }))
      $.world.spawn(Body.prefab, Body.at(gate, { x: 0, y: 2.5 }))
      $.world.spawn(Body.prefab, Body.at(ball, { x: 0, y: 5 }))
      return { crossed: false, landed: false }
    },
    update: {
      Contact($, { phase, sensor }) {
        if (phase !== "begin") return $.model
        return sensor ? $.evolve({ crossed: true }) : $.evolve({ landed: true }).emit(new Landed({ ticks: $.tick }))
      }
    }
  })
  return { Landing, LandingLogic }
}
