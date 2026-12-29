import R from "@dimforge/rapier3d-compat"
import type { Physics3D } from "arcadekit/physics/3d"
import { initialize, open } from "../../internal/runtime.js"
import { publish, synchronize } from "./bodies.js"
import { queries } from "./queries.js"

const ready = initialize(R)

export async function start(): Promise<{ readonly solver: Physics3D.Solver; readonly close: () => void }> {
  await ready()
  return open({
    dimension: 3,
    create({ gravity, lengthUnit }) {
      const world = new R.World(gravity)
      world.lengthUnit = lengthUnit
      return world
    },
    load: bytes => R.World.restoreSnapshot(bytes),
    queue: () => new R.EventQueue(true),
    step: (world, queue) => world.step(queue),
    synchronize, mixed: ({ config }) => config.shape.kind === "compound", publish, queries
  })
}
