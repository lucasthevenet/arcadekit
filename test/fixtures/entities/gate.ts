/** One ball, one sensor gate and one floor. The ball itself hears what it touches. */
import { Schema } from "effect"
import { Entity, Message, Scene } from "arcadekit"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"

export class Crossed extends Message.make("Crossed") {}
export class Landed extends Message.make("Landed", { ticks: Schema.Int }) {}

export const Gate = Entity.make("Gate", { has: Body.parts(Body.fixed({ shape: Shape.box(2, 0.2), sensor: true })) })
export const Floor = Entity.make("Floor", { has: Body.parts(Body.fixed({ shape: Shape.box(12, 0.5) })) })
export const Ball = Entity.make("Ball", {
  has: Body.parts(Body.dynamic({ shape: Shape.circle(0.25), ccd: true })),
  accepts: [Physics2D.Touch],
  emits: [Crossed, Landed],
  on: {
    Touch: ({ emit, tick, has }, { phase, other }) => {
      if (phase === "begin") emit(has(other, Gate) ? new Crossed() : new Landed({ ticks: tick }))
    }
  }
})

export const Landing = Scene.simulation({
  name: "Landing",
  entities: [Ball, Gate, Floor],
  systems: [Physics2D.define({ gravity: { x: 0, y: -9.81 }, substeps: 2 })],
  model: Schema.Struct({ crossed: Schema.Boolean }),
  accepts: [Crossed],
  emits: [Landed]
})

export const LandingLogic = Landing.logic({
  init: ({ world }) => {
    world.spawn(Floor, { pose: { x: 0, y: -0.25 } })
    world.spawn(Gate, { pose: { x: 0, y: 2.5 } })
    world.spawn(Ball, { pose: { x: 0, y: 5 } })
    return { crossed: false }
  },
  on: { Crossed: $ => $.evolve({ crossed: true }) }
})
