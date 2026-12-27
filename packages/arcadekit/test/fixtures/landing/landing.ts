/**
 * One ball, one sensor gate and one floor in an ECS world with a solver.
 *
 * The node holds the world, so it is checkpointed, rolled back and replayed with the state beside it, and the node hears
 * the solver's own `Contact` message as it hears any other message of the world.
 */
import { Effect, Schema } from "effect"
import { Message, Node } from "arcadekit"
import { Query, World } from "arcadekit/ecs"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"

export class Landed extends Message.make("Landed", { ticks: Schema.Int }) {}

/** Describes the physics and loads no solver. The program that runs the game provides one, such as `Rapier2D.layer`. */
export const physics = Physics2D.define({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
const Air = World.define(physics)
const ball = Body.dynamic({ shape: Shape.circle(0.25), ccd: true })
const gate = Body.fixed({ shape: Shape.box(2, 0.2), sensor: true })
const floor = Body.fixed({ shape: Shape.box(12, 0.5) })
const visible = Query.make({ read: { pose: Body.Pose, body: Body.Config } })

export class Landing extends Node.Service<Landing>()("Landing", {
  make: Effect.fnUntraced(function*() {
    const air = yield* World.add("Air", Air, world => {
      world.spawn(Body.prefab, Body.at(floor, { x: 0, y: -0.25 }))
      world.spawn(Body.prefab, Body.at(gate, { x: 0, y: 2.5 }))
      world.spawn(Body.prefab, Body.at(ball, { x: 0, y: 5 }))
    })
    const ticks = yield* Node.state(0)
    const crossed = yield* Node.state(false)
    const landed = yield* Node.state(false)
    yield* Node.process(ticks.update(n => n + 1))
    yield* Node.connect(air.heard(Physics2D.Contact), Effect.fnUntraced(function*({ phase, sensor }) {
      if (phase !== "begin") return
      if (sensor) return yield* crossed.set(true)
      yield* landed.set(true)
      yield* Node.announce(new Landed({ ticks: yield* ticks.get }))
    }))
    return {
      air: air.view, crossed: crossed.get, landed: landed.get,
      /** All there is to draw. */
      bodies: Effect.map(air.view, world => world.rows(visible))
    }
  })
}) {}

export const LandingGame = Node.simulation(Landing, {
  emits: [Landed],
  shows: {
    model: Schema.Struct({ crossed: Schema.Boolean, landed: Schema.Boolean }),
    read: landing => Effect.all({ crossed: landing.crossed, landed: landing.landed })
  }
})
