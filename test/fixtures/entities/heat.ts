/** A boost and a gun both get too hot. The rule is written once, and each of the two has heat of its own. */
import { Behavior, Component, Entity, Field, Input, Message, Scene } from "arcadekit"
import { Position } from "./parts.ts"

/** Something that heats up. At `limit` it jams, and it works again once it is cold. */
export const EngineHeat = Behavior.make("EngineHeat", {
  state: { heat: Field.f32(0), jammed: Field.bool(false), limit: Field.f32(1), cooling: Field.f32(0.5) },
  step: ({ state, dt }) => {
    if (state.heat >= state.limit) state.jammed = true
    state.heat = Math.max(0, state.heat - state.cooling * dt)
    if (state.heat === 0) state.jammed = false
  }
})
/** The same rule under another name, so that an entity can have both. */
export const GunHeat = EngineHeat.as("GunHeat")

export const Panel = Input.actions("Panel", {
  Boost: Input.button([Input.key("ShiftLeft")]),
  Fire: Input.button([Input.key("Space")])
})

export const Speed = Component.make("Speed", { metres: Field.f32(0) })

/** Goes faster while its button is down and the engine is not jammed. */
export const Burner = Behavior.make("Burner", {
  change: [EngineHeat],
  write: [Speed],
  input: { Boost: Panel.Boost },
  phase: "decide",
  step: ({ engineHeat, speed, input, dt }) => {
    const burning = input.Boost && !engineHeat.jammed
    speed.metres = burning ? 20 : 10
    if (burning) engineHeat.heat += 2 * dt
  }
})

export class Shot extends Message.make("Shot") {}

/** One shot per press, unless the gun is jammed. */
export const Trigger = Behavior.make("Trigger", {
  change: [GunHeat],
  input: { Fire: Panel.Fire },
  emits: [Shot],
  on: {
    Fire: ({ gunHeat, emit }) => {
      if (gunHeat.jammed) return
      gunHeat.heat += 0.4
      emit(new Shot())
    }
  }
})

export const Racer = Entity.make("Racer", { has: [Position, Speed, EngineHeat, Burner] })
export const Turret = Entity.make("Turret", { has: [Position, GunHeat, Trigger] })
/** It has both. They heat, jam and cool on their own. */
export const Tank = Entity.make("Tank", {
  has: [Position, Speed, EngineHeat({ cooling: 0.25 }), Burner, GunHeat, Trigger]
})

export const Proving = Scene.simulation({ name: "Proving", entities: [Racer, Turret, Tank], emits: [Shot] })
export const ProvingLogic = Proving.logic({
  init: ({ world }) => {
    world.spawn(Racer, { owner: "anyone", position: { x: 0, y: 0 } })
    world.spawn(Turret, { owner: "anyone", position: { x: 5, y: 0 } })
    world.spawn(Tank, { owner: "anyone", position: { x: 9, y: 0 } })
  }
})
