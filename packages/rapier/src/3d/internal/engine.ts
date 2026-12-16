import R from "@dimforge/rapier3d-compat"
import { Phase, System } from "arcadekit/ecs"
import { Body, Physics3D } from "arcadekit/physics/3d"
import { initialize, runtime } from "../../internal/runtime.js"
import { bodies, publish, synchronize } from "./bodies.js"
import { queries } from "./queries.js"

const ready = initialize(R)

export async function open(config: Physics3D.Definition) {
  await ready()
  const { frame, advance, close } = runtime(config, {
    dimension: 3,
    name: "Physics3D.Frame", version: `rapier3d/${R.version()}/1`, schema: Body.schema,
    initial() {
      const world = new R.World(config.gravity)
      world.lengthUnit = config.lengthUnit ?? 1
      return world
    },
    load: bytes => R.World.restoreSnapshot(bytes),
    queue: () => new R.EventQueue(true),
    step: (world, queue) => world.step(queue),
    synchronize, publish, queries
  })
  const step = System.define("Rapier3D", {
    phase: Phase.physics, query: bodies, write: { frame },
    events: config.events ? [Physics3D.Contact] : []
  }).make(({ rows, dt, resources, emit }) => {
    const next = advance(resources.frame, rows, dt)
    resources.frame = next
    if (config.events) for (const contact of next.contacts) emit(contact)
  })
  const api: Physics3D.Integration = Object.freeze({
    frame, components: Object.freeze(Object.values(Body.parts)),
    resources: Object.freeze([frame] as const), systems: Object.freeze([step])
  })
  return { api, close }
}
