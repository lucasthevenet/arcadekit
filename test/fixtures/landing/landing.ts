/**
 * One ball, one sensor gate and one floor: the smallest physics scene there is.
 *
 * The entities belong to the simulation, so they are checkpointed, rolled back and replayed with the model beside them,
 * and the solver's own `Contact` message reaches `on` like any other.
 */
import { Schema } from "effect"
import { Entity, Message, Scene } from "arcadekit"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"

export class Landed extends Message.make("Landed", { ticks: Schema.Int }) {}

/** Describes the physics and loads no solver. The program that runs the scene provides one, such as `Rapier2D.layer`. */
export const physics = Physics2D.define({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
const Ball = Entity.make("Ball", { has: Body.parts(Body.dynamic({ shape: Shape.circle(0.25), ccd: true })) })
const Gate = Entity.make("Gate", { has: Body.parts(Body.fixed({ shape: Shape.box(2, 0.2), sensor: true })) })
const Floor = Entity.make("Floor", { has: Body.parts(Body.fixed({ shape: Shape.box(12, 0.5) })) })

export const Landing = Scene.simulation({
  name: "Landing",
  entities: [Floor, Gate, Ball],
  systems: [physics],
  model: Schema.Struct({ crossed: Schema.Boolean, landed: Schema.Boolean }),
  accepts: [Physics2D.Contact],
  emits: [Landed],
  shares: ({ model }) => model
})

export const LandingLogic = Landing.logic({
  init: $ => {
    $.world.spawn(Floor, { pose: { x: 0, y: -0.25 } })
    $.world.spawn(Gate, { pose: { x: 0, y: 2.5 } })
    $.world.spawn(Ball, { pose: { x: 0, y: 5 } })
    return { crossed: false, landed: false }
  },
  on: {
    Contact($, { phase, sensor }) {
      if (phase !== "begin") return $.model
      return sensor ? $.evolve({ crossed: true }) : $.evolve({ landed: true }).emit(new Landed({ ticks: $.tick }))
    }
  }
})
