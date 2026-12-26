import { Effect, Schema } from "effect"
import { Input, Message, Node } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, Resource, System, World } from "arcadekit/ecs"

export const Position = Component.struct("Position", { x: Field.i32(), y: Field.i32() })
export const Velocity = Component.struct("Velocity", { x: Field.i32(), y: Field.i32() })
export const Cargo = Component.value("Cargo", Schema.Struct({ parcel: Schema.String }))
export const Frozen = Component.tag("Frozen")
export const FinishLine = Resource.make("FinishLine", Schema.Int, () => 12)
export const Courier = Prefab.make("Courier", { position: Position, velocity: Velocity, cargo: Cargo })

export class Dispatched extends Message.make("Dispatched", { parcel: Schema.String, speed: Schema.Int }) {}
export class Delivered extends Message.make("Delivered", { parcel: Schema.String, tick: Schema.Int }) {}
export class InvalidSpeed extends Message.make("InvalidSpeed") {}
export class RecordDelivery extends Message.make("RecordDelivery", { parcel: Schema.String }) {}

export const Orders = Input.actions("Orders", {
  Dispatch: Input.choice({ parcel: Schema.String, speed: Schema.Int })
})

export const Movers = Query.make({ read: { v: Velocity }, write: { p: Position }, without: [Frozen] })
export const Drift = System.define("Drift", { phase: Phase.motion, query: Movers }).make(({ rows }) => {
  rows.forEach(({ p, v }) => {
    p.x += v.x
    p.y += v.y
  })
})

export const Packages = Query.make({ read: { at: Position, cargo: Cargo } })
const Delivery = System.define("Delivery", {
  phase: Phase.contacts, query: Packages, read: { line: FinishLine }, commands: true,
  sends: [RecordDelivery], emits: [Delivered]
}).make(({ rows, resources, tick, send, emit, despawn }) => {
  rows.forEach(({ entity, at, cargo: { parcel } }) => {
    if (at.x >= resources.line) {
      send(new RecordDelivery({ parcel }))
      emit(new Delivered({ parcel, tick }))
      despawn(entity)
    }
  })
})

export const Course = World.define({
  components: [Position, Velocity, Frozen, Cargo],
  resources: [FinishLine],
  systems: [Drift, Delivery]
})

/** Sends couriers down a course and counts what they deliver. */
export class Couriers extends Node.Service<Couriers>()("Couriers", {
  make: Effect.fnUntraced(function*({ distance }: { readonly distance: number }) {
    const course = yield* World.add("Course", Course, world => world.setResource(FinishLine, distance))
    const delivered = yield* Node.state(0)
    const arrived = course.heard(RecordDelivery)
    yield* Node.connect(arrived, () => delivered.update(n => n + 1))
    yield* Node.connect(Node.pressed(Orders.Dispatch), Effect.fnUntraced(function*({ data: { parcel, speed } }) {
      if (speed <= 0 || speed > 12) return yield* Node.announce(new InvalidSpeed())
      yield* course.change(world => void world.spawn(Courier, {
        position: { x: 0, y: 0 }, velocity: { x: speed, y: 0 }, cargo: { parcel }
      }))
      yield* Node.announce(new Dispatched({ parcel, speed }))
    }))
    return { course: course.view, delivered: delivered.get, arrived }
  })
}) {}

export const CouriersGame = Node.simulation(Couriers, { input: [Orders], emits: [Dispatched, InvalidSpeed, Delivered] })
