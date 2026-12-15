import type * as Schema from "effect/Schema"
import { PhysicsDebug, type Geometry } from "../world.js"
import type { Binding, Material, Solver } from "./bodies.js"
import { frames, restore, type Snapshot, type World } from "./checkpoint.js"
import { collect, type Queue } from "./contacts.js"
import type { Contact } from "./definition.js"

/** Cache WASM initialization across scopes, allowing a failed import or init to be retried. */
export function initialize(engine: { init(): Promise<void>; version(): string }) {
  let initialized: Promise<void> | undefined
  return () => initialized ??= engine.init().then(() => {
    if (engine.version() !== "0.21.0") throw new Error("Expected Rapier 0.21.0")
  }).catch(error => {
    initialized = undefined
    throw error
  })
}

export function runtime<W extends World, Q extends Queue, B extends Material, Rows, Queries, const Name extends string>(
  config: { readonly substeps: number },
  adapter: {
    readonly name: Name
    readonly dimension: 2 | 3
    readonly version: string
    readonly schema: Schema.Codec<B>
    readonly initial: () => W
    readonly load: (bytes: Uint8Array) => W
    readonly queue: () => Q
    readonly step: (world: W, queue: Q) => void
    readonly synchronize: (world: W, previous: readonly Binding<B>[], rows: Rows) => {
      readonly links: readonly Binding<B>[]
      readonly colliders: ReadonlyMap<number, Binding<B>>
      readonly retired: ReadonlySet<number>
    }
    readonly publish: (world: W, links: readonly Binding<B>[], rows: Rows) => void
    readonly queries: (read: () => Solver<W, B>) => Queries
  }
) {
  // A working world is only a cache. A branch, rollback or historical query
  // reloads its own solver state, even when several sessions share one layer.
  let cache: (Solver<W, B> & { snapshot: Snapshot<B> }) | undefined
  let closed = false
  function read(snapshot: Snapshot<B>): Solver<W, B> {
    if (closed) throw new Error("Rapier scope has closed")
    if (cache?.snapshot !== snapshot) {
      const solver = restore(snapshot, adapter.load)
      cache?.world.free()
      cache = { ...solver, snapshot }
    }
    return cache
  }

  const initial = adapter.initial()
  let empty: Snapshot<B>
  try {
    empty = { bytes: initial.takeSnapshot(), links: [], contacts: [] }
  } finally {
    initial.free()
  }
  type Frame = Queries & { readonly contacts: readonly Contact[] }
  const { resource, wrap, unwrap } = frames<B, Frame, Name>(
    adapter.name, adapter.version, JSON.stringify(config), adapter.schema, empty, read,
    snapshot => ({ contacts: snapshot.contacts, ...adapter.queries(() => read(snapshot)) })
  )
  // Keep diagnostics off the schema and the hot path. Historical geometry is
  // requested lazily through the same snapshot cache as ordinary scene queries.
  const frame: typeof resource = Object.freeze({
    ...resource,
    [PhysicsDebug](value: unknown): Geometry {
      const snapshot = unwrap(value as Frame)
      return {
        dimension: adapter.dimension, bytes: snapshot.bytes.byteLength, bodies: snapshot.links.length,
        contacts: snapshot.contacts.reduce((count, c) => count + Number(c.phase !== "end"), 0),
        lines: () => read(snapshot).world.debugRender().vertices
      }
    }
  })
  const queue = adapter.queue()
  function advance(current: Frame, rows: Rows, dt: number): Frame {
    const previous = unwrap(current)
    const { world } = read(previous)
    cache = undefined
    try {
      const { links, colliders, retired } = adapter.synchronize(world, previous.links, rows)
      const batch = collect(previous.contacts, colliders, retired)
      world.timestep = dt / config.substeps
      for (let i = 0; i < config.substeps; i++) {
        adapter.step(world, queue)
        batch.drain(queue, i)
      }
      adapter.publish(world, links, rows)
      const contacts = batch.finish(config.substeps - 1)
      const snapshot = { bytes: world.takeSnapshot(), links, contacts }
      const next = wrap(snapshot)
      cache = { snapshot, world, colliders }
      return next
    } finally {
      if (!cache) world.free()
    }
  }
  function close() {
    if (closed) return
    closed = true
    cache?.world.free()
    cache = undefined
    queue.free()
  }
  return { frame, advance, close }
}
