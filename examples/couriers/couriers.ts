import { Schema } from "effect"
import { Action, Event, Rejection, Scene, Tick } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, Resource, System, World } from "arcadekit/ecs"

export const Position = Component.struct("Position", { x: Field.i32(), y: Field.i32() })
export const Velocity = Component.struct("Velocity", { x: Field.i32(), y: Field.i32() })
export const Cargo = Component.value("Cargo", Schema.Struct({ parcel: Schema.String }))
export const Frozen = Component.tag("Frozen")
export const FinishLine = Resource.make("FinishLine", Schema.Int, () => 12)
export const Courier = Prefab.make("Courier", { position: Position, velocity: Velocity, cargo: Cargo })

export class Dispatched extends Event.make("Dispatched", { parcel: Schema.String, speed: Schema.Int }) {}
export class Delivered extends Event.make("Delivered", { parcel: Schema.String, tick: Schema.Int }) {}
export class InvalidSpeed extends Rejection.make("InvalidSpeed") {}
export class Dispatch extends Action.make("Dispatch", {
  input: { parcel: Schema.String, speed: Schema.Int },
  events: [Dispatched], rejects: [InvalidSpeed]
}) {}

export const Movers = Query.make({ read: { v: Velocity }, write: { p: Position }, without: [Frozen] })
export const Drift = System.define("Drift", { phase: Phase.motion, query: Movers }).make(({ rows }) => {
  rows.forEach(({ p, v }) => {
    p.x += v.x
    p.y += v.y
  })
})

export const Packages = Query.make({ read: { at: Position, cargo: Cargo } })
const Delivery = System.define("Delivery", {
  phase: Phase.contacts, query: Packages, read: { line: FinishLine }, commands: true, events: [Delivered]
}).make(({ rows, resources, tick, emit, despawn }) => {
  rows.forEach(({ entity, at, cargo }) => {
    if (at.x >= resources.line) {
      emit(new Delivered({ parcel: cargo.parcel, tick }))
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
  actions: [Dispatch], events: [Delivered]
}).logic({
  init({ world }) {
    world.setResource(FinishLine, distance)
    return { delivered: 0 }
  },
  update: {
    Dispatch($, { parcel, speed }) {
      if (speed <= 0 || speed > 12) return $.reject(new InvalidSpeed())
      return $.write(world => {
        world.spawn(Courier, {
          position: { x: 0, y: 0 }, velocity: { x: speed, y: 0 }, cargo: { parcel }
        })
      }).emit(new Dispatched({ parcel, speed }))
    },
    Delivered: $ => $.evolve({ delivered: n => n + 1 })
  },
  invariants: {
    NoMissedDeliveries: (_, world) => world.rows(Packages).every(row => row.at.x < world.resource(FinishLine))
  }
})

export const Couriers = deliveryRoute(12)
