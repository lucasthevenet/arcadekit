import type * as Schema from "effect/Schema"
import { Physics } from "arcadekit/physics"
import type { Binding, Material, Solver } from "./bodies.js"
import { frames, restore, type Snapshot, type World } from "./checkpoint.js"
import { collect, type Queue } from "./contacts.js"

/** Part of every checkpoint, so it is written here instead of read from a solver that may not be loaded yet. */
const release = "0.21.0"

/** Cache WASM initialization across scopes, allowing a failed import or init to be retried. */
export function initialize(engine: { init(): Promise<void>; version(): string }) {
  let initialized: Promise<void> | undefined
  return () => initialized ??= engine.init().then(() => {
    if (engine.version() !== release) throw new Error("Expected Rapier " + release)
  }).catch(error => {
    initialized = undefined
    throw error
  })
}

/** What a dimension needs from its solver, available once the WASM module has loaded. */
export interface Native<W extends World, Q extends Queue, B extends Material, Rows, Queries> {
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

/** Everything that lives in WASM memory, or came from it, while a definition is open. */
interface Live<W extends World, Q extends Queue, B extends Material, Rows, Queries> {
  readonly native: Native<W, Q, B, Rows, Queries>
  readonly queue: Q
  readonly empty: Snapshot<B>
  users: number
  // A working world is only a cache. A branch, rollback or historical query
  // reloads its own solver state, even when several sessions share one layer.
  cache: (Solver<W, B> & { readonly snapshot: Snapshot<B> }) | undefined
}

function start<W extends World, Q extends Queue, B extends Material, Rows, Queries>(
  native: Native<W, Q, B, Rows, Queries>
): Live<W, Q, B, Rows, Queries> {
  const world = native.initial()
  try {
    const empty = { bytes: world.takeSnapshot(), links: [], contacts: [] }
    return { native, queue: native.queue(), empty, users: 0, cache: undefined }
  } finally {
    world.free()
  }
}

export function runtime<W extends World, Q extends Queue, B extends Material, Rows, Queries, const Name extends string>(
  config: { readonly substeps: number },
  { name, dimension, schema }: {
    readonly name: Name
    readonly dimension: 2 | 3
    readonly schema: Schema.Codec<B>
  },
  load: () => Promise<Native<W, Q, B, Rows, Queries>>
) {
  let live: Live<W, Q, B, Rows, Queries> | undefined
  function running() {
    if (!live) {
      throw new Error("Rapier scope has closed or was never opened. Provide the physics definition's `layer` to the program that runs the scene.")
    }
    return live
  }
  function read(snapshot: Snapshot<B>): Solver<W, B> {
    const state = running()
    if (state.cache?.snapshot !== snapshot) {
      const solver = restore(snapshot, state.native.load)
      state.cache?.world.free()
      state.cache = { ...solver, snapshot }
    }
    return state.cache
  }

  type Frame = Queries & { readonly contacts: readonly Physics.Contact[] }
  const { resource, wrap, unwrap } = frames<B, Frame, Name>(
    name, `rapier${dimension}d/${release}/1`, JSON.stringify(config), schema, () => running().empty, read,
    snapshot => ({ contacts: snapshot.contacts, ...running().native.queries(() => read(snapshot)) })
  )
  // Keep diagnostics off the schema and the hot path. Historical geometry is
  // requested lazily through the same snapshot cache as ordinary scene queries.
  const frame = Physics.withDiagnostics(resource, value => {
    const snapshot = unwrap(value)
    return {
      dimension, bytes: snapshot.bytes.byteLength, bodies: snapshot.links.length,
      contacts: snapshot.contacts.reduce((count, c) => count + Number(c.phase !== "end"), 0),
      lines: () => read(snapshot).world.debugRender().vertices
    }
  })
  function advance(current: Frame, rows: Rows, dt: number): Frame {
    const previous = unwrap(current)
    const { world } = read(previous)
    const state = running()
    const { native, queue } = state
    state.cache = undefined
    try {
      const { links, colliders, retired } = native.synchronize(world, previous.links, rows)
      const batch = collect(previous.contacts, colliders, retired)
      world.timestep = dt / config.substeps
      for (let i = 0; i < config.substeps; i++) {
        native.step(world, queue)
        batch.drain(queue, i)
      }
      native.publish(world, links, rows)
      const contacts = batch.finish(config.substeps - 1)
      const snapshot = { bytes: world.takeSnapshot(), links, contacts }
      const next = wrap(snapshot)
      state.cache = { snapshot, world, colliders }
      return next
    } finally {
      if (!state.cache) world.free()
    }
  }

  /** Independent programs can hold one definition open. The last one to call its release frees the solver state. */
  async function open() {
    const native = await load()
    const state = live ??= start(native)
    state.users++
    return () => {
      if (--state.users) return
      live = undefined
      state.cache?.world.free()
      state.queue.free()
    }
  }
  return { frame, advance, open }
}
