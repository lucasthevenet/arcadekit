import R from "@dimforge/rapier2d-compat"
import * as Phase from "../../ecs/Phase.js"
import * as System from "../../ecs/System.js"
import * as Body from "../Body.js"
import * as Physics2D from "../Physics2D.js"
import { bodies, publish, synchronize } from "./bodies.js"
import { frames, restore, type Snapshot } from "./checkpoint.js"
import { collect } from "./contacts.js"
import type { Solver } from "./queries.js"

let initialized: Promise<void> | undefined

export async function open(config: Physics2D.Definition) {
  initialized ??= R.init().catch(error => {
    initialized = undefined
    throw error
  })
  await initialized
  if (R.version() !== "0.21.0") throw new Error("Expected Rapier 2D 0.21.0")

  // A single working world is a cache, never the source of truth. A branch,
  // rollback or query on an older frame reloads its complete solver state.
  let cache: (Solver & { snapshot: Snapshot }) | undefined
  let closed = false
  function read(snapshot: Snapshot): Solver {
    if (closed) throw new Error("Rapier scope has closed")
    if (cache?.snapshot !== snapshot) {
      const solver = restore(snapshot)
      cache?.world.free()
      cache = { ...solver, snapshot }
    }
    return cache
  }

  const initial = new R.World(config.gravity)
  let empty: Snapshot
  try {
    empty = { bytes: initial.takeSnapshot(), links: [], contacts: [] }
  } finally {
    initial.free()
  }
  const { resource: frame, wrap, unwrap } = frames(config, empty, read)
  const step = System.define("Rapier2D", {
    phase: Phase.physics, query: bodies, write: { frame },
    events: config.events ? [Physics2D.Contact] : []
  }).make(({ rows, dt, resources, emit }) => {
    const previous = unwrap(resources.frame)
    const { world } = read(previous)
    cache = undefined
    try {
      const { links, colliders, retired } = synchronize(world, previous.links, rows)
      const batch = collect(previous.contacts, colliders, retired)
      world.timestep = dt / config.substeps
      for (let i = 0; i < config.substeps; i++) {
        world.step(queue)
        batch.drain(queue, i)
      }
      publish(world, links, rows)
      const contacts = batch.finish(config.substeps - 1)
      const snapshot = { bytes: world.takeSnapshot(), links, contacts }
      resources.frame = wrap(snapshot)
      if (config.events) for (const contact of contacts) emit(contact)
      cache = { snapshot, world, colliders }
    } finally {
      if (!cache) world.free()
    }
  })
  const api: Physics2D.Integration = Object.freeze({
    frame, components: Object.freeze(Object.values(Body.parts)),
    resources: Object.freeze([frame] as const), systems: Object.freeze([step])
  })
  const queue = new R.EventQueue(true)
  function close() {
    if (closed) return
    closed = true
    cache?.world.free()
    cache = undefined
    queue.free()
  }
  return { api, close }
}
