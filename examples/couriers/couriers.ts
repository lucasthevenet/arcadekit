import { Schema } from "effect"
import { Message, Event, Scene, Tick } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, Resource, System, World } from "arcadekit/ecs"

export const Position = Component.struct("Position", { x: Field.i32(), y: Field.i32() })
export const Velocity = Component.struct("Velocity", { x: Field.i32(), y: Field.i32() })
export const Cargo = Component.value("Cargo", Schema.Struct({ parcel: Schema.String }))
export const Frozen = Component.tag("Frozen")
export const FinishLine = Resource.make("FinishLine", Schema.Int, () => 12)
export const Courier = Prefab.make("Courier", { position: Position, velocity: Velocity, cargo: Cargo })

export class Dispatched extends Event.make("Dispatched", { parcel: Schema.String, speed: Schema.Int }) {}
export class Delivered extends Event.make("Delivered", { parcel: Schema.String, tick: Schema.Int }) {}
export class InvalidSpeed extends Event.make("InvalidSpeed") {}
export class RecordDelivery extends Message.make("RecordDelivery", { input: { parcel: Schema.String } }) {}
export class Dispatch extends Message.make("Dispatch", { input: { parcel: Schema.String, speed: Schema.Int } }) {}

export const Movers = Query.make({ read: { v: Velocity }, write: { p: Position }, without: [Frozen] })
export const Drift = System.define("Drift", { phase: Phase.motion, query: Movers }).make(({ rows }) => {
  rows.forEach(({ p, v }) => {
    p.x += v.x
    p.y += v.y
  })
})

export const Packages = Query.make({ read: { at: Position, cargo: Cargo } })
const Delivery = System.define("Delivery", {
  phase: Phase.contacts, query: Packages, read: { line: FinishLine }, commands: true, messages: [RecordDelivery]
}).make(({ rows, resources, send, despawn }) => {
  rows.forEach(({ entity, at, cargo }) => {
    if (at.x >= resources.line) {
      send(new RecordDelivery({ parcel: cargo.parcel }))
      despawn(entity)
    }
  })
})

export const Course = World.define({
  components: [Position, Velocity, Frozen, Cargo],
  resources: [FinishLine],
  systems: [Drift, Delivery]
})

export const deliveryRoute = (distance: number) => Scene.define({
  name: "Couriers", clock: Tick.fixed(60), world: Course,
  model: Schema.Struct({ delivered: Schema.Int }),
  messages: [Dispatch, RecordDelivery], events: [Dispatched, InvalidSpeed, Delivered]
}).logic({
  init({ world }) {
    world.setResource(FinishLine, distance)
    return { delivered: 0 }
  },
  update: {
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
  },
  invariants: {
    NoMissedDeliveries: (_, world) => world.rows(Packages).every(row => row.at.x < world.resource(FinishLine))
  }
})

export const Couriers = deliveryRoute(12)
