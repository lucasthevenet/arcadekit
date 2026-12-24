import { Courier, Course, Frozen, Movers, Packages, Velocity } from "../../../../../test/fixtures/couriers/couriers.ts"

const velocity = { x: 1, y: 0 }
export const initial = Course.initial(world => {
  for (const parcel of ["A", "B", "C"]) {
    const id = world.spawn(Courier, { cargo: { parcel }, position: { x: 32, y: 18 }, velocity })
    if (parcel === "B") world.attach(id, Frozen)
    if (parcel === "C") world.detach(id, Velocity)
  }
})

export function toggle(view: typeof initial, index: number, key: "velocity" | "frozen") {
  const { entity } = view.rows(Packages)[index]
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
  return view.rows(Packages).map(({ entity, cargo }) => ({
    name: cargo.parcel,
    velocity: view.has(entity, Velocity),
    frozen: view.has(entity, Frozen),
    matches: movers.has(entity)
  }))
}
