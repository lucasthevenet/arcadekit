import type { Physics } from "arcadekit/physics"
import type { Binding, Live, Material } from "./bodies.js"
import { collect, type Queue } from "./contacts.js"
import { restore, type World } from "./world.js"

/** Part of every checkpoint. A solver package that reports another version does not start. */
const release = "0.21.0"
/** Live worlds one solver keeps. Beyond it the least recently used is freed, and costs a restore when it is needed. */
const capacity = 32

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

/** What one dimension adds to the shared solver, available once its WASM module has loaded. */
export interface Native<
  W extends World, Q extends Queue, B extends Material, Settings extends { readonly substeps: number }, Rows, V, P, S
> {
  readonly dimension: 2 | 3
  /**
   * Whether the shape of a body has parts. Rapier keeps the contacts of each part in a table whose order depends on how
   * the world came to be. A world that went on and one that was loaded then move alike, but save different bytes.
   */
  readonly parts: (config: B) => boolean
  readonly create: (settings: Settings) => W
  readonly load: (bytes: Uint8Array) => W
  readonly queue: () => Q
  readonly step: (world: W, queue: Q) => void
  readonly synchronize: (world: W, previous: readonly Binding<B>[], rows: Rows) => {
    readonly links: readonly Binding<B>[]
    readonly retired: ReadonlySet<number>
  }
  readonly publish: (world: W, links: readonly Binding<B>[], rows: Rows) => void
  readonly queries: (read: () => Live<W, B>) => Physics.Queries<V, P, S>
  readonly lines: (live: Live<W, B>) => Float32Array
}

/** Open one solver for all the worlds of a program. `close` frees what it holds in WASM memory. */
export function open<
  W extends World, Q extends Queue, B extends Material, Settings extends { readonly substeps: number }, Rows, V, P, S
>(native: Native<W, Q, B, Settings, Rows, V, P, S>): {
  readonly solver: Physics.Solver<Settings, B, Rows, V, P, S>
  readonly close: () => void
} {
  type Snapshot = Physics.Snapshot<B>
  const version = `rapier${native.dimension}d/${release}/2`
  const queue = native.queue()
  // A native world is only a cache of the snapshot it was read from or stepped to, least recently used first. A step
  // moves it on to the next snapshot, so matches that tick in turn each keep theirs. A branch, a rollback or a query on
  // an old frame restores its own bytes.
  const cache = new Map<Snapshot, Live<W, B>>()
  let closed = false

  function check() {
    if (closed) throw new Error("Rapier scope has closed")
  }
  function keep(snapshot: Snapshot, live: Live<W, B>) {
    cache.delete(snapshot)
    cache.set(snapshot, live)
    for (const [oldest, { world }] of cache) {
      if (cache.size <= capacity) break
      cache.delete(oldest)
      world.free()
    }
    return live
  }
  function read(snapshot: Snapshot): Live<W, B> {
    check()
    return keep(snapshot, cache.get(snapshot) ?? restore(snapshot, native.load))
  }
  /**
   * Take a world out of the cache to change it. After that it no longer matches its snapshot, and one that fails
   * halfway matches none. Bytes must depend on nothing but the bytes before them, or a player who joins late or rolls
   * back seems to have another world. So a world of shapes with parts is loaded anew for each tick.
   */
  function take(snapshot: Snapshot): W {
    const live = cache.get(snapshot)
    cache.delete(snapshot)
    if (live && !snapshot.links.some(({ config }) => native.parts(config))) return live.world
    live?.world.free()
    return restore(snapshot, native.load).world
  }

  return {
    solver: {
      version,
      step(settings, previous, rows, dt) {
        check()
        const world = previous ? take(previous) : native.create(settings)
        try {
          const { substeps } = settings
          const { links, retired } = native.synchronize(world, previous?.links ?? [], rows)
          const colliders = new Map(links.map(link => [link.collider, link]))
          const batch = collect(previous?.contacts ?? [], colliders, retired)
          world.timestep = dt / substeps
          for (let i = 0; i < substeps; i++) {
            native.step(world, queue)
            batch.drain(queue, i)
          }
          native.publish(world, links, rows)
          const contacts = batch.finish(substeps - 1)
          const snapshot: Snapshot = { solver: version, bytes: world.takeSnapshot(), links, contacts }
          keep(snapshot, { world, colliders })
          return snapshot
        } catch (error) {
          world.free()
          throw error
        }
      },
      restore(_settings, snapshot) {
        const live = () => read(snapshot)
        live()
        return { ...native.queries(live), lines: () => native.lines(live()) }
      }
    },
    close() {
      closed = true
      for (const { world } of cache.values()) world.free()
      cache.clear()
      queue.free()
    }
  }
}
