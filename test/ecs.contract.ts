/** What the compiler refuses of a world and its rules. `game/types.contract.ts` has the mistakes of a definition. */
import { Effect, Schema } from "effect"
import { Behavior, Component, Entity, Field, Input, Message, Query, Relation, Resource, Scene, System, World } from "arcadekit"
import { Cargo, Courier, Delivered, FinishLine, Frozen, Position, Velocity } from "./fixtures/couriers/couriers.ts"

declare const id: Entity.Id
declare const course: World.Writer<typeof Courier | typeof Position | typeof Velocity | typeof Frozen | typeof FinishLine>
declare const view: World.View<typeof Courier | typeof Position | typeof Velocity | typeof FinishLine>
const Movers = Query.make({ read: [Velocity], write: [Position], without: [Frozen] })
const Extra = Component.make("Extra", { z: Field.u16() })
const Other = Resource.make("Other", Schema.Int, () => 0)

const state = view.rows(Query.make({ read: [Velocity], write: [Position] }))[0]!
// @ts-expect-error a snapshot is immutable, even one of a query that writes
state.position.x++
// @ts-expect-error a view cannot despawn an entity
view.despawn(id)
// @ts-expect-error no entity of this world has it
view.get(id, Extra)
// @ts-expect-error no rule of this world reads it
view.resource(Other)
// @ts-expect-error a query for what this world has not
view.count(Query.make({ read: [Extra] }))

// @ts-expect-error wrong component value
course.set(id, Position, { x: "bad" })
// @ts-expect-error a mark has nothing to set
course.set(id, Frozen, true)
// @ts-expect-error a mark takes no value
course.attach(id, Frozen, true)
// @ts-expect-error a resource keeps its schema
course.setResource(FinishLine, "12")

// A helper that needs little takes the world of a scene that has more, and none that has less.
const shift = (world: World.Builder<typeof Position>) => world.set(id, Position, { x: 1 })
shift(course)
declare const bare: World.Writer<typeof Velocity>
// @ts-expect-error this world has no positions
shift(bare)

System.make("Editor", {
  phase: "act", queries: { movers: Movers, packages: { read: [Position, Cargo] } },
  read: [FinishLine], emits: [Delivered],
  step: $ => {
    $.queries.movers.forEach(row => {
      row.position.x += row.velocity.x
      // @ts-expect-error read-only column
      row.velocity.x++
      // @ts-expect-error unknown field
      row.position.z = 0
      // @ts-expect-error unknown name
      void row.cargo
      $.queries.packages.forEach(({ position }) => {
        // @ts-expect-error each query keeps its own read-only columns, though the other one writes this component
        position.x++
      })
    })
    $.queries.movers.chunks(({ position, velocity }) => {
      const xs: Int32Array = position.x
      xs[0] = velocity.x[0]!
      // @ts-expect-error read-only numeric column
      velocity.x[0] = 1
    })
    // @ts-expect-error undeclared query
    $.queries.walls
    // @ts-expect-error read-only resource
    $.finishLine = 0
    // @ts-expect-error a message that it does not list
    $.emit({ _tag: "Other" })
    // @ts-expect-error a row does not outlive its visit
    $.queries.movers.forEach(async () => {})
  }
})
const Label = Component.value("Label", Schema.String)
const Sparse = System.make("Sparse", {
  phase: "act", queries: { labels: { read: [Label] } },
  step: ({ queries }) => {
    // @ts-expect-error a chunk has the packed columns, and text is not one
    queries.labels.chunks(({ label }) => { void label })
  }
})
// @ts-expect-error no suspended effects in a rule
System.make("IO", { step: () => Effect.void })
// @ts-expect-error no promises in a rule
System.make("Async", { step: async () => {} })
// @ts-expect-error a mark can only be attached or detached
Query.make({ write: [Frozen] })

// @ts-expect-error a query of a system has to find something in the scene
Scene.simulation({ name: "Empty", systems: [Sparse] })
const Master = Relation.one("Master")
const Follow = Behavior.make("Follow", { read: [Master, Position], step: ({ get, master }) => {
  if (master) get(master, Position)
} })
// @ts-expect-error it needs a master
Entity.make("Dog", { has: [Position, Follow] })

Scene.simulation({ name: "Plain" }).logic({ step: $ => {
  // @ts-expect-error a scene without entities and systems has no world
  $.world.rows(Movers)
  return $
} })

const Reins = Input.actions("Reins", { Jump: Input.button() })
// @ts-expect-error only a player gives input
System.make("Impersonate", { emits: [Reins.Jump] })
class Approved extends Message.authority("Approved") {}
// @ts-expect-error only a policy speaks for the authority
System.make("Forge", { emits: [Approved] })
