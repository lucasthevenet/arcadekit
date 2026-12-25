/** A turret stands on a truck and goes where that goes. The wind is the same for everybody. */
import { Schema } from "effect"
import { Behavior, Entity, Field, Input, Relation, Resource, Scene } from "arcadekit"
import { Move } from "./driving.ts"
import { Heading, Position, Velocity } from "./parts.ts"
import { Gun } from "./turret.ts"

/** Points from what is mounted to what carries it. A turret goes when its truck does. */
export const Mount = Relation.one("Mount", { onDelete: "cascade" })

/** Stands where the entity stands that it is mounted on. */
export const Ride = Behavior.make("Ride", {
  read: [Mount],
  write: [Position],
  after: [Move],
  step: ({ mount, position, get }) => {
    const carrier = mount && get(mount, Position)
    if (!carrier) return
    position.x = carrier.x
    position.y = carrier.y
  }
})

/** Metres per second to the right. */
export const Wind = Resource.make("Wind", Schema.Finite, () => 0)

/** Rolls at its own speed, and the wind pushes it. */
export const Roll = Behavior.make("Roll", {
  state: { speed: Field.f32(3) },
  read: [Wind],
  write: [Velocity],
  step: ({ state, wind, velocity }) => { velocity.x = state.speed + wind }
})

export const Truck = Entity.make("Truck", { has: [Position, Velocity, Roll, Move] })
export const RoofGun = Entity.make("RoofGun", { has: [Position({ x: 0, y: 0 }), Mount, Ride, Heading, Gun] })

export const Weather = Input.actions("Weather", { Gust: Input.button([Input.key("KeyW")]), Crash: Input.button([Input.key("KeyC")]) })
export const Convoy = Scene.simulation({ name: "Convoy", entities: [Truck, RoofGun], input: Weather })
export const ConvoyLogic = Convoy.logic({
  init: ({ world }) => {
    const truck = world.spawn(Truck, { position: { x: 0, y: 0 } })
    world.spawn(RoofGun, { mount: truck })
    world.spawn(RoofGun, { mount: null, position: { x: -9, y: 0 } })
  },
  on: {
    Gust: $ => $.write(world => world.setResource(Wind, 5)),
    Crash: $ => $.write(world => world.rows(Truck).forEach(truck => world.despawn(truck.entity)))
  }
})
