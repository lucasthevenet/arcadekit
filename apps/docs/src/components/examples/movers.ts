import { Schema } from "effect"
import { Component, Field, Prefab, Query, World } from "arcadekit/ecs"

const Position = Component.struct("Position", { x: Field.i32(), y: Field.i32() })
const Velocity = Component.struct("Velocity", { x: Field.i32(), y: Field.i32() })
const Frozen = Component.tag("Frozen")
const Name = Component.value("Name", Schema.String)
const Courier = Prefab.make("Courier", { name: Name, position: Position, velocity: Velocity })
const Course = World.define({ components: [Position, Velocity, Frozen, Name] })
const Couriers = Query.make({ read: { name: Name } })
const Movers = Query.make({ read: { v: Velocity }, write: { p: Position }, without: [Frozen] })

const velocity = { x: 1, y: 0 }
export const initial = Course.initial(world => {
  for (const name of ["A", "B", "C"]) {
    const id = world.spawn(Courier, { name, position: { x: 32, y: 18 }, velocity })
    if (name === "B") world.attach(id, Frozen)
    if (name === "C") world.detach(id, Velocity)
  }
})

export function toggle(view: typeof initial, index: number, key: "velocity" | "frozen") {
  const { entity } = view.rows(Couriers)[index]
  return Course.commands(view, world => {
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
  const movers = new Set(view.rows(Movers).map(row => row.entity))
  return view.rows(Couriers).map(({ entity, name }) => ({
    name,
    velocity: view.has(entity, Velocity),
    frozen: view.has(entity, Frozen),
    matches: movers.has(entity)
  }))
}
