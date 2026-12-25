/**
 * The asset leases of one renderer surface.
 *
 * A panel that declares a manifest with `withAssets` draws nothing until its values are in hand. The **surface** owns
 * those leases, not the scene: a panel without a size of its own has no surface, so the surface it is drawn inside
 * acquires its manifest the first time it draws that panel, in the surface's scope, and releases it when it stops.
 *
 * The lease follows the drawing, which the surface checks once per commit, at its first draw of it: it then gives
 * back the lease of every panel it did not draw during the **previous** commit. A panel a view skips on some frames
 * of one commit therefore keeps its lease, and so does one it skips for a single commit, which is what a panel that
 * blinks with the display needs. A later draw acquires the manifest again, and the store's idle cache usually
 * answers that at once.
 */
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import type * as Fiber from "effect/Fiber"
import type * as Scope from "effect/Scope"
import type { Asset, Manifest } from "../../assets/index.js"

/** The loaded value of each entry of a manifest, by its name. */
export type Values = Readonly<Record<string, unknown>>

/** One panel's hold on one manifest at one node of the surface. */
interface Entry {
  /** The fiber that holds the lease. The panel that owns the surface has none: its scope is the surface's. */
  fiber?: Fiber.Fiber<void>
  values?: Values
  /** Whether the surface drew this panel since the last check. */
  drawn: boolean
}

export interface Leases {
  /**
   * The values one panel holds at one node, or `undefined` while they load. The first ask starts the load in the
   * surface's scope; every later ask marks the lease as still in use.
   */
  readonly of: (key: string, manifest: Manifest.Entries) => Values | undefined
  /**
   * Acquire before the first draw, for the panel that owns the surface. Its lease lives as long as the surface, so
   * it is never released by a draw that leaves it out.
   */
  readonly hold: (
    key: string, manifest: Manifest.Entries
  ) => Effect.Effect<void, Asset.LoadError, Asset.Store | Scope.Scope>
  /** Release what the surface did not draw since the last check. The surface does this once per commit. */
  readonly settle: () => void
  /** How many manifests this surface holds, for a test that watches the leases of one surface. */
  readonly size: () => number
}

/**
 * Open the lease book of one surface.
 *
 * `fork` starts a fiber in the surface's scope, which is how a draw, which cannot wait, asks for a load. `acquire`
 * is the manifest loader, and `failed` reports a load that failed, which ends the host rather than leaving a panel
 * blank for ever.
 */
export function leases(options: {
  readonly fork: (effect: Effect.Effect<void, never, Asset.Store>) => Fiber.Fiber<void>
  readonly acquire: (
    manifest: Manifest.Entries
  ) => Effect.Effect<Values, Asset.LoadError, Asset.Store | Scope.Scope>
  readonly failed: (cause: unknown) => void
}): Leases {
  const entries = new Map<string, Entry>()

  /** Hold one manifest for as long as the fiber lives. Interrupting the fiber closes its scope and the lease. */
  const holding = (entry: Entry, manifest: Manifest.Entries) =>
    Effect.scoped(Effect.flatMap(
      options.acquire(manifest),
      values => Effect.andThen(Effect.sync(() => { entry.values = values }), Effect.never)
    )).pipe(Effect.catchCause(cause =>
      Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.sync(() => options.failed(Cause.squash(cause)))))

  return {
    of(key, manifest) {
      const found = entries.get(key)
      if (found) {
        found.drawn = true
        return found.values
      }
      const entry: Entry = { drawn: true }
      entries.set(key, entry)
      // A store that answers without suspending sets the values before this returns, so the first draw already has them.
      entry.fiber = options.fork(holding(entry, manifest))
      return entry.values
    },
    hold: (key, manifest) =>
      Effect.map(options.acquire(manifest), values => void entries.set(key, { values, drawn: true })),
    settle() {
      for (const [key, entry] of entries) {
        if (entry.drawn) {
          entry.drawn = false
          continue
        }
        // The surface's own panel has no fiber: its lease ends with the surface, never with a draw.
        if (entry.fiber === undefined) continue
        entries.delete(key)
        entry.fiber.interruptUnsafe()
      }
    },
    size: () => entries.size
  }
}
