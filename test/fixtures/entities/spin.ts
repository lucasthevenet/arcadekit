/** One rule on several kinds of entity: coins and keys spin, each at a rate of its own, and a sign stands still. */
import { Behavior, Entity, Field, Scene } from "arcadekit"
import { Heading, Position } from "./parts.ts"

export const Spin = Behavior.make("Spin", {
  state: { rate: Field.f32(1) },
  write: [Heading],
  step: ({ state, heading, dt }) => { heading.angle += state.rate * dt }
})

export const Coin = Entity.make("Coin", { has: [Position, Heading, Spin({ rate: 3 })] })
export const Key = Entity.make("Key", { has: [Position, Heading, Spin] })
/** It faces somewhere and does not spin, because nothing here says it does. */
export const Sign = Entity.make("Sign", { has: [Position, Heading] })

export const Room = Scene.simulation({ name: "Room", entities: [Coin, Key, Sign] })

export const RoomLogic = Room.logic({
  init: ({ world }) => {
    world.spawn(Coin, { position: { x: 0, y: 0 } })
    world.spawn(Coin, { position: { x: 1, y: 0 }, spin: { rate: 6 } })
    world.spawn(Key, { position: { x: 2, y: 0 } })
    world.spawn(Sign, { position: { x: 3, y: 0 }, heading: { angle: 1 } })
  }
})
