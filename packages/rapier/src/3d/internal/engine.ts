import R from "@dimforge/rapier3d-compat"
import type { Body, Physics3D } from "arcadekit/physics/3d"
import { initialize, type Native } from "../../internal/runtime.js"
import { publish, synchronize } from "./bodies.js"
import { queries } from "./queries.js"
import type { Rows } from "./rows.js"

const ready = initialize(R)

export async function native(config: Physics3D.Definition): Promise<
  Native<R.World, R.EventQueue, Body.Definition, Rows, Omit<Physics3D.Frame, "contacts">>
> {
  await ready()
  return {
    initial() {
      const world = new R.World(config.gravity)
      world.lengthUnit = config.lengthUnit ?? 1
      return world
    },
    load: bytes => R.World.restoreSnapshot(bytes),
    queue: () => new R.EventQueue(true),
    step: (world, queue) => world.step(queue),
    synchronize, publish, queries
  }
}
