import { Effect, Schema } from "effect"
import { Input, Message, Node } from "arcadekit"
import { Component, Entity, Field, Phase, Query, Relation, Resource, System, World } from "arcadekit/ecs"
import {
  Cargo, Courier, Course, Delivered, Dispatched,
  Drift, FinishLine, Frozen, Movers, Packages, Position, Velocity
} from "./fixtures/couriers/couriers.ts"

declare const id: Entity.Entity
const view = Course.initial(() => {})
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
System.define("Editor", { ...spec, read: { line: FinishLine } }).make($ => {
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
  // @ts-expect-error only `queries` gives named queries
  $.queries
  // @ts-expect-error read-only resource
  $.resources.line = 0
  // @ts-expect-error the system lists nothing in `sends`
  $.send(new Delivered({ parcel: "box", tick: 1 }))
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
const Handover = System.define("Handover", {
  phase: Phase.contacts, queries: { movers: Movers, packages: Packages }
}).make($ => {
  $.queries.movers.forEach(mover => {
    $.queries.packages.forEach(({ at, cargo }) => {
      mover.p.x = at.x + cargo.parcel.length
      // @ts-expect-error each query keeps its own read-only columns, though the other one writes this component
      at.x++
    })
    // @ts-expect-error read-only column
    mover.v.x++
  })
  $.queries.movers.chunks(({ p, v }) => { p.x[0] = v.x[0]! })
  // @ts-expect-error chunks only expose packed components
  $.queries.packages.chunks(() => {})
  // @ts-expect-error async rows cannot outlive their borrow
  $.queries.movers.forEach(async () => {})
  // @ts-expect-error undeclared query
  $.queries.walls
  // @ts-expect-error only `query` gives `rows`
  $.rows
})
// @ts-expect-error a named query needs all its components too
World.define({ components: [Position, Velocity, Frozen], systems: [Handover] })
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
Node.Service<{ readonly Held: true }>()("Held", {
  make: Effect.fnUntraced(function*() {
    const held = yield* World.add("Course", Course)
    // @ts-expect-error a node reads only what its world registers
    void (yield* held.view).resource(Other)
    yield* held.change(world => {
      // @ts-expect-error and writes only that
      world.attach(id, Extra, { z: 1 })
    })
    // @ts-expect-error a change is over when it returns
    yield* held.change(async () => {})
  })
})

const Reins = Input.actions("Reins", { Jump: Input.button() })
// @ts-expect-error only a player gives input
System.define("Impersonate", { phase: Phase.motion, sends: [Reins.Jump] })
class Approved extends Message.authority("Approved") {}
// @ts-expect-error only a policy speaks for the authority
System.define("Forge", { phase: Phase.motion, sends: [Approved] })
System.define("Record", { phase: Phase.motion, sends: [Delivered] }).make(({ send }) => {
  send(new Delivered({ parcel: "box", tick: 1 }))
  // @ts-expect-error the system does not list this message in what it sends
  send(new Dispatched({ parcel: "box", speed: 1 }))
})
