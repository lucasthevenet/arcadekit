import R from "@dimforge/rapier2d-compat"
import * as Phase from "../../ecs/Phase.js"
import * as System from "../../ecs/System.js"
import { initialize, runtime } from "../../internal/physics/runtime.js"
import * as Body from "../Body.js"
import * as Physics2D from "../Physics2D.js"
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
    phase: Phase.physics, query: bodies, write: { frame },
    events: config.events ? [Physics2D.Contact] : []
  }).make(({ rows, dt, resources, emit }) => {
    const next = advance(resources.frame, rows, dt)
    resources.frame = next
    if (config.events) for (const contact of next.contacts) emit(contact)
  })
  const api: Physics2D.Integration = Object.freeze({
    frame, components: Object.freeze(Object.values(Body.parts)),
    resources: Object.freeze([frame] as const), systems: Object.freeze([step])
  })
  return { api, close }
}
