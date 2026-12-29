import R from "@dimforge/rapier2d-compat"
import type { Physics2D } from "arcadekit/physics/2d"
import { initialize, open } from "../../internal/runtime.js"
import { loader } from "../../internal/world.js"
import { mixed, publish, synchronize } from "./bodies.js"
import { queries } from "./queries.js"

const ready = initialize(R)

export async function start(): Promise<{ readonly solver: Physics2D.Solver; readonly close: () => void }> {
  await ready()
  return open({
    dimension: 2,
    create: settings => new R.World(settings.gravity),
    load: loader(R),
    queue: () => new R.EventQueue(true),
    step: (world, queue) => world.step(queue),
    synchronize, mixed, publish, queries
  })
}
