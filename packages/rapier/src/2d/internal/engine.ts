import R from "@dimforge/rapier2d-compat"
import { Physics } from "arcadekit/physics"
import { Phase, System } from "arcadekit/ecs"
import { Body, Physics2D } from "arcadekit/physics/2d"
import { initialize, runtime } from "../../internal/runtime.js"
import { bodies, publish, synchronize } from "./bodies.js"
import { queries } from "./queries.js"

const ready = initialize(R)

export async function open(config: Physics2D.Definition) {
  await ready()
  const { frame, advance, close } = runtime(config, {
    dimension: 2,
    name: "Physics2D.Frame", version: `rapier2d/${R.version()}/1`, schema: Body.schema,
    initial: () => new R.World(config.gravity),
    load: bytes => R.World.restoreSnapshot(bytes),
    queue: () => new R.EventQueue(true),
    step: (world, queue) => world.step(queue),
    synchronize, publish, queries
  })
  const step = System.define("Rapier2D", {
    phase: Phase.physics, query: bodies, write: { frame }
  }).make(({ rows, dt, resources }) => {
    const next = advance(resources.frame, rows, dt)
    resources.frame = next
  })
  const api: Physics2D.Integration = Object.freeze({
    frame, components: Object.freeze(Object.values(Body.parts)),
    resources: Object.freeze([frame] as const), systems: Object.freeze([Physics.withContacts(step, frame, Physics2D.Contact)])
  })
  return { api, close }
}
