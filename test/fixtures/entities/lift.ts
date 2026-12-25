/** A rule that one kind of entity has and no other ever will. It is written where the entity is, as in a scene. */
import { Entity, Field, Scene } from "arcadekit"
import { Scalar } from "arcadekit/math"
import { Position } from "./parts.ts"

export const Lift = Entity.make("Lift", {
  has: [Position],
  state: { top: Field.f32(4), speed: Field.f32(0), wait: Field.timer(30) },
  on: { wait: ({ state, position }) => { state.speed = position.y > 0 ? -2 : 2 } },
  step: ({ state, position, dt }) => {
    if (state.speed === 0) return
    position.y = Scalar.clamp(position.y + state.speed * dt, 0, state.top)
    if (position.y > 0 && position.y < state.top) return
    state.speed = 0
    state.wait = 30
  }
})

export const Shaft = Scene.simulation({ name: "Shaft", entities: [Lift] })
export const ShaftLogic = Shaft.logic({ init: ({ world }) => { world.spawn(Lift, { position: { x: 0, y: 0 } }) } })
