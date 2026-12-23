import R from "@dimforge/rapier2d-compat"
import type { Body, Physics2D } from "arcadekit/physics/2d"
import { initialize, type Native } from "../../internal/runtime.js"
import { publish, synchronize } from "./bodies.js"
import { queries } from "./queries.js"
import type { Rows } from "./rows.js"

const ready = initialize(R)

export async function native(config: Physics2D.Definition): Promise<
  Native<R.World, R.EventQueue, Body.Definition, Rows, Omit<Physics2D.Frame, "contacts">>
> {
  await ready()
  return {
    initial: () => new R.World(config.gravity),
    load: bytes => R.World.restoreSnapshot(bytes),
    queue: () => new R.EventQueue(true),
    step: (world, queue) => world.step(queue),
    synchronize, publish, queries
  }
}
