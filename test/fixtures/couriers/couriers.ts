import { Schema } from "effect"
import { Behavior, Component, Entity, Field, Input, Message, Query, Resource, Scene } from "arcadekit"

export const Position = Component.make("Position", { x: Field.i32(), y: Field.i32() })
export const Velocity = Component.make("Velocity", { x: Field.i32(), y: Field.i32() })
export const Cargo = Component.value("Cargo", Schema.Struct({ parcel: Schema.String }))
export const Frozen = Component.make("Frozen")
export const FinishLine = Resource.make("FinishLine", Schema.Int, () => 12)

export class Dispatched extends Message.make("Dispatched", { parcel: Schema.String, speed: Schema.Int }) {}
export class Delivered extends Message.make("Delivered", { parcel: Schema.String, tick: Schema.Int }) {}
export class InvalidSpeed extends Message.make("InvalidSpeed") {}
export class RecordDelivery extends Message.make("RecordDelivery", { parcel: Schema.String }) {}

export const Orders = Input.actions("Orders", {
  Dispatch: Input.choice({ parcel: Schema.String, speed: Schema.Int })
})

export const Movers = Query.make({ read: { v: Velocity }, write: { p: Position }, without: [Frozen] })
export const Drift = Behavior.make("Drift", {
  read: { v: Velocity }, write: { p: Position }, without: [Frozen], phase: "motion",
  step: ({ p, v }) => {
    p.x += v.x
    p.y += v.y
  }
})

export const Packages = Query.make({ read: { at: Position, cargo: Cargo } })
const Delivery = Behavior.make("Delivery", {
  read: { at: Position, cargo: Cargo, line: FinishLine }, phase: "contacts", emits: [RecordDelivery],
  step: ({ at, cargo, line, emit, despawn }) => {
    if (at.x < line) return
    emit(new RecordDelivery({ parcel: cargo.parcel }))
    despawn()
  }
})

export const Courier = Entity.make("Courier", {
  has: { position: Position, velocity: Velocity, cargo: Cargo, drift: Drift, delivery: Delivery },
  can: { frozen: Frozen }
})

export const Couriers = Scene.simulation({
  name: "Couriers",
  props: Schema.Struct({ distance: Schema.Int }),
  model: Schema.Struct({ delivered: Schema.Int }),
  entities: [Courier],
  input: Orders,
  accepts: [RecordDelivery],
  emits: [Dispatched, InvalidSpeed, Delivered],
  invariants: {
    NoMissedDeliveries: ({ world }) => world.rows(Packages).every(row => row.at.x < world.resource(FinishLine))
  }
})

export const CouriersLogic = Couriers.logic({
  init({ props, world }) {
    world.setResource(FinishLine, props.distance)
    return { delivered: 0 }
  },
  on: {
    Dispatch($, { parcel, speed }) {
      if (speed <= 0 || speed > 12) return $.emit(new InvalidSpeed())
      return $.write(world => {
        world.spawn(Courier, {
          position: { x: 0, y: 0 }, velocity: { x: speed, y: 0 }, cargo: { parcel }
        })
      }).emit(new Dispatched({ parcel, speed }))
    },
    RecordDelivery: ($, { parcel }) => $.evolve({ delivered: n => n + 1 })
      .emit(new Delivered({ parcel, tick: $.tick }))
  }
})
