import { Effect, Schema } from "effect"
import { Message, Player, Scene, Tick } from "arcadekit"
import { Component, Entity, Field, Phase, Query, Relation, Resource, System, World } from "arcadekit/ecs"
import {
  RecordDelivery, Cargo, Courier, Couriers, Course, Delivered,
  Drift, FinishLine, Frozen, Movers, Packages, Position
} from "../examples/couriers/couriers.ts"

declare const id: Entity.Entity
const view = Couriers.initial({}).world
const Extra = Component.struct("Extra", { z: Field.u16() })
const Other = Resource.make("Other", Schema.Int, () => 0)
const state = view.rows(Movers)[0]!
// @ts-expect-error snapshot fields are immutable even for a writing query
state.p.x++
// @ts-expect-error a snapshot cannot despawn an entity
view.despawn(id)
// @ts-expect-error cannot inject an entity reference as a live handle
view.get({ index: 0, generation: 1 }, Position)
// @ts-expect-error foreign component
view.get(id, Extra)
// @ts-expect-error foreign resource
view.resource(Other)
// @ts-expect-error foreign query
view.count(Query.make({ read: { extra: Extra } }))

Course.initial(world => {
  // @ts-expect-error missing velocity
  world.spawn(Courier, { position: { x: 0, y: 0 }, cargo: { parcel: "a" } })
  // @ts-expect-error wrong component value
  world.set(id, Position, { x: "bad", y: 0 })
  // @ts-expect-error tags cannot hold a value
  world.attach(id, Frozen, true)
  // @ts-expect-error invalid schema-backed value
  world.attach(id, Cargo, { parcel: 1 })
  // @ts-expect-error resource schema must match
  world.setResource(FinishLine, "12")
})

const spec = { phase: Phase.motion, query: Movers } as const
System.define("Editor", { ...spec, read: { line: FinishLine }, events: [Delivered] }).make($ => {
  $.rows.forEach(row => {
    row.p.x += row.v.x
    // @ts-expect-error read-only column
    row.v.x++
    // @ts-expect-error unknown field
    row.p.z = 0
    // @ts-expect-error unknown alias
    row.cargo.parcel
  })
  $.rows.chunks(({ p, v }) => {
    const xs: Int32Array = p.x
    xs[0] = v.x[0]!
    // @ts-expect-error read-only numeric column
    v.x[0] = 1
  })
  // @ts-expect-error no structural capability
  $.despawn(id)
  // @ts-expect-error read-only resource
  $.resources.line = 0
  // @ts-expect-error event outside the declared subset
  $.emit({ _tag: "Other" })
  // @ts-expect-error async rows cannot outlive their borrow
  $.rows.forEach(async () => {})
})
// @ts-expect-error no suspended effects in a system
System.define("IO", spec).make(() => Effect.void)
// @ts-expect-error no promises in a system
System.define("Async", spec).make(async () => {})
System.define("Sparse", { phase: Phase.motion, query: Packages }).make(({ rows }) => {
  // @ts-expect-error chunks only expose packed components
  rows.chunks(() => {})
})
// @ts-expect-error incomplete world registration
World.define({ components: [Position], systems: [Drift] })
// @ts-expect-error a group still requires all its components
World.define({ components: [Position], systems: System.group(Drift) })
const Owner = Relation.one("Owner")
const Parent = Relation.parent("Parent")
const follow = System.define("Follow", { phase: Phase.motion, relations: [Owner], commands: true }).make($ => {
  $.targets(id, Owner)
  // @ts-expect-error no access to the parent hierarchy
  $.relate(id, Parent, id)
})
// @ts-expect-error relationship is missing from this world
World.define({ components: [], relations: [Parent], systems: [follow] })
// @ts-expect-error tags can only be attached or detached
Query.make({ write: { frozen: Frozen } })
const simple = Scene.define({ name: "Plain", model: Schema.Struct({}), clock: Tick.fixed(60) })
simple.logic({ init: () => ({}), step: $ => {
  // @ts-expect-error scene has no ECS plan
  $.world.rows(Movers)
  return $.model
} })

class Jump extends Message.player("Jump") {}
// @ts-expect-error a system cannot supply an authenticated player identity
System.define("Impersonate", { phase: Phase.motion, messages: [Jump] })
// @ts-expect-error membership belongs to the engine
System.define("Forge", { phase: Phase.motion, messages: [Player.RosterChanged] })
System.define("Record", { phase: Phase.motion, messages: [RecordDelivery] }).make(({ send }) => {
  send(new RecordDelivery({ parcel: "box" }))
  // @ts-expect-error events are outputs
  send(new Delivered({ parcel: "box", tick: 1 }))
})
