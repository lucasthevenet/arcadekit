/**
 * A player and a bot drive the same car.
 *
 * Whoever drives writes an `Intent`, `Boost` changes it, and `Drive` turns it into a velocity. So nothing but `Drive`
 * ever writes the velocity, and none of the three knows who is at the wheel.
 */
import { Behavior, Component, Entity, Field, Input, Message, Scene } from "arcadekit"
import { Scalar, Vec2 } from "arcadekit/math"
import { Heading, Position, Velocity } from "./parts.ts"

/** What the driver wants, from -1 to 1. */
export const Intent = Component.make("Intent", { throttle: Field.f32(0), turn: Field.f32(0) })

export class Ignite extends Message.make("Ignite") {}

/** Twice the throttle for half a second. */
export const Boost = Behavior.make("Boost", {
  state: { left: Field.timer(0) },
  change: [Intent],
  accepts: [Ignite],
  phase: "decide",
  on: { Ignite: ({ state }) => { state.left = 30 } },
  step: ({ state, intent }) => { if (state.left > 0) intent.throttle *= 2 }
})

export const Wheel = Input.actions("Wheel", {
  Throttle: Input.axis([Input.keys("KeyS", "KeyW")]),
  Turn: Input.axis([Input.keys("KeyD", "KeyA")]),
  Nitro: Input.button([Input.key("Space")])
})

/** Drives with the controls of the player that the car belongs to. */
export const Human = Behavior.make("Human", {
  write: [Intent],
  input: Wheel,
  sends: [Ignite],
  phase: "decide",
  on: { Nitro: ({ send, entity }) => send(entity, new Ignite()) },
  step: ({ intent, input }) => {
    intent.throttle = input.Throttle
    intent.turn = input.Turn
  }
})

/** Drives to one place, and boosts while it is far away. */
export const Bot = Behavior.make("Bot", {
  state: { x: Field.f32(0), y: Field.f32(0) },
  read: [Position, Heading],
  write: [Intent],
  sends: [Ignite],
  phase: "decide",
  step: ({ state, position, heading, intent, send, entity }) => {
    const off = Scalar.atan2(state.y - position.y, state.x - position.x) - heading.angle
    const distance = Vec2.distance(position, state)
    intent.throttle = distance < 0.5 ? 0 : 1
    intent.turn = Scalar.clamp(Math.atan2(Math.sin(off), Math.cos(off)) * 4, -1, 1)
    if (distance > 20) send(entity, new Ignite())
  }
})

/** The one rule that decides how fast a car goes. */
export const Drive = Behavior.make("Drive", {
  state: { speed: Field.f32(8) },
  read: [Intent],
  write: [Heading, Velocity],
  step: ({ state, intent, heading, velocity, dt }) => {
    heading.angle += intent.turn * 2 * dt
    const { x, y } = Vec2.scale(Vec2.fromAngle(heading.angle), intent.throttle * state.speed)
    velocity.x = x
    velocity.y = y
  }
})

/** Goes where its velocity takes it. It runs after whatever writes the velocity. */
export const Move = Behavior.make("Move", {
  read: [Velocity],
  write: [Position],
  step: ({ position, velocity, dt }) => {
    position.x += velocity.x * dt
    position.y += velocity.y * dt
  }
})

export const chassis = [Position, Heading, Velocity, Intent, Boost, Move] as const
export const Car = Entity.make("Car", { has: [...chassis, Drive, Human] })
export const Rival = Entity.make("Rival", { has: [...chassis, Drive({ speed: 7 }), Bot] })

export const Street = Scene.simulation({ name: "Street", entities: [Car, Rival] })

export const StreetLogic = Street.logic({
  init: ({ world, players }) => {
    players.forEach((owner, lane) => world.spawn(Car, { owner, position: { x: 0, y: lane * 3 } }))
    world.spawn(Rival, { position: { x: 0, y: -3 }, bot: { x: 30, y: -3 } })
  }
})
