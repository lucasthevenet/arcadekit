/** A mine that a car drops. All a mine does stands in the mine. A car knows only how to drop one and how to defuse one. */
import { Schema } from "effect"
import { Behavior, Entity, Field, Input, Message, Scene } from "arcadekit"
import { Scalar, Vec2 } from "arcadekit/math"
import { Move } from "./driving.ts"
import { Position, Velocity } from "./parts.ts"

export const Pedals = Input.actions("Pedals", { Throttle: Input.axis([Input.keys("KeyA", "KeyD")]) })

/** Pulls the car towards the speed its driver wants, so a push from outside wears off. */
export const Engine = Behavior.make("Engine", {
  state: { speed: Field.f32(8), grip: Field.f32(5) },
  write: [Velocity],
  input: Pedals,
  step: ({ state, velocity, input, dt }) => {
    velocity.x += (input.Throttle * state.speed - velocity.x) * state.grip * dt
    velocity.y -= velocity.y * state.grip * dt
  }
})

class Defuse extends Message.make("Defuse") {}
export class Exploded extends Message.make("Exploded") {}

export const Mine = Entity.make("Mine", {
  has: [Position],
  state: { arming: Field.timer(120), blink: Field.timer(0), lit: Field.bool(false) },
  queries: { cars: { read: [Position], with: [Engine] }, loose: { read: [Position], change: [Velocity] } },
  accepts: [Defuse],
  emits: [Exploded],
  on: { Defuse: ({ despawn }) => despawn() },
  step: ({ state, position, queries, emit, despawn }) => {
    if (state.arming > 0) return
    let nearest = Infinity
    queries.cars.forEach(car => { nearest = Math.min(nearest, Vec2.distance(position, car.position)) })
    if (nearest > 2) {
      if (state.blink > 0) return
      state.lit = !state.lit
      state.blink = Scalar.clamp(Math.round(nearest * 3), 6, 60)
      return
    }
    queries.loose.forEach(({ position: at, velocity }) => {
      if (Vec2.distance(position, at) > 5) return
      const push = Vec2.scale(Vec2.normalize(Vec2.subtract(at, position)), 12)
      velocity.x += push.x
      velocity.y += push.y
    })
    emit(new Exploded())
    despawn()
  }
})

export const Hands = Input.actions("Hands", {
  Drop: Input.button([Input.key("Space")]),
  Defuse: Input.button([Input.key("KeyE")])
})

export const Miner = Behavior.make("Miner", {
  read: [Position],
  input: Hands,
  queries: { mines: Mine },
  spawns: [Mine],
  sends: [Defuse],
  on: {
    Drop: ({ position, spawn }) => { spawn(Mine, { position }) },
    Defuse: ({ position, queries, send }) => queries.mines.forEach(mine => {
      if (Vec2.distance(position, mine.position) <= 3) send(mine.entity, new Defuse())
    })
  }
})

export const Car = Entity.make("Car", { has: [Position, Velocity, Engine, Move, Miner] })
/** Nobody drives it, and an explosion sends it off all the same. */
export const Barrel = Entity.make("Barrel", { has: [Position, Velocity, Move] })

export const Minefield = Scene.simulation({
  name: "Minefield",
  entities: [Car, Barrel],
  model: Schema.Struct({ explosions: Schema.Int }),
  accepts: [Exploded]
})
export const MinefieldLogic = Minefield.logic({
  init: ({ world, players }) => {
    players.forEach((owner, i) => world.spawn(Car, { owner, position: { x: i * 20, y: 0 } }))
    world.spawn(Barrel, { position: { x: 0, y: 4 } })
    world.spawn(Barrel, { position: { x: 0, y: 6 } })
    return { explosions: 0 }
  },
  on: { Exploded: $ => $.evolve({ explosions: n => n + 1 }) }
})
