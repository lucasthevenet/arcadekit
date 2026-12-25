import { Schema } from "effect"
import { Component, Entity, Field, Query, World } from "arcadekit"

const Position = Component.make("Position", { x: Field.i32(), y: Field.i32() })
const Velocity = Component.make("Velocity", { x: Field.i32(), y: Field.i32() })
const Frozen = Component.make("Frozen")
const Name = Component.value("Name", Schema.String)
const Courier = Entity.make("Courier", {
  has: { name: Name, position: Position }, can: { velocity: Velocity, frozen: Frozen }
})
const Course = World.make({ entities: [Courier] })
const Movers = Query.make({ read: { v: Velocity }, write: { p: Position }, without: [Frozen] })

const velocity = { x: 1, y: 0 }
export const initial = Course.initial(world => {
  for (const name of ["A", "B", "C"]) {
    world.spawn(Courier, {
      name, position: { x: 32, y: 18 }, ...(name !== "C" && { velocity }), ...(name === "B" && { frozen: true })
    })
  }
})

export function toggle(view: typeof initial, index: number, key: "velocity" | "frozen") {
  const { entity } = view.rows(Courier)[index]
  return Course.edit(view, world => {
    if (key === "velocity") {
      if (view.has(entity, Velocity)) world.detach(entity, Velocity)
      else world.attach(entity, Velocity, velocity)
    } else {
      if (view.has(entity, Frozen)) world.detach(entity, Frozen)
      else world.attach(entity, Frozen)
    }
  })
}

export function inspect(view: typeof initial) {
  const movers = new Set(view.rows(Movers).map(row => row.entity.index))
  return view.rows(Courier).map(({ entity, name, velocity, frozen }) => ({
    name, velocity: velocity !== undefined, frozen: frozen !== undefined, matches: movers.has(entity.index)
  }))
}
