import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Layer from "effect/Layer"
import * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import type { Entries } from "./Manifest.js"
import type { Any, LoadError, Ref, Value } from "./reference.js"
import { make, type Request, type Service, type Settings } from "./internal/store.js"

export * from "./reference.js"
export { bundle, type Bundle } from "./Manifest.js"
export type { Progress } from "./internal/download.js"
export { make, type Request, type Service, type Settings, type Stats } from "./internal/store.js"

export class Store extends Context.Service<Store, Service>()("arcadekit/Asset/Store") {}
export const layer = (options?: Settings) => Layer.effect(Store, make(options))

/**
 * Acquire a lease on an asset. Concurrent requests can share the load. When the scope closes, the store releases this lease and can evict the entry.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Asset } from "arcadekit/assets"
 *
 * export const read = Effect.scoped(
 *   Asset.acquire(Asset.text("data:text/plain,Welcome"))
 * ).pipe(Effect.provide(Asset.layer()))
 * ```
 *
 * @category Loading
 * @since 1.0.0-alpha.0
 */
export const acquire = <A>(ref: Ref<A>, options?: Request) =>
  Effect.flatMap(Store, store => store.acquire(ref, options))
export const invalidate = (ref: Any) => Effect.flatMap(Store, store => store.invalidate(ref))
export const clear = Effect.flatMap(Store, store => store.clear)
export const stats = Effect.flatMap(Store, store => store.stats)
export const progress = Stream.unwrap(Effect.map(Store, store => store.progress))

export interface Batch extends Request {
  readonly concurrency?: number
  readonly onProgress?: (progress: { readonly ref: Any; readonly completed: number; readonly total: number }) => void
}

export type Values<T extends Entries> = { readonly [K in keyof T & string]: T[K] extends Any ? Value<T[K]> : never }

/** A batch owns one child scope. Failure or interruption releases every successful sibling. */
function batch(refs: readonly Any[], options: Batch = {}) {
  const concurrency = options.concurrency ?? 6
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new RangeError("Invalid batch concurrency")
  return Effect.gen(function*() {
    const store = yield* Store
    const scope = yield* Scope.fork(yield* Effect.scope)
    let completed = 0
    return yield* Effect.forEach(refs, ref => Effect.map(store.acquire(ref, options), value => {
      options.onProgress?.({ ref, completed: ++completed, total: refs.length })
      return value
    }), { concurrency }).pipe(
      Scope.provide(scope),
      Effect.onError(cause => Scope.close(scope, Exit.failCause(cause)))
    )
  })
}

/** Acquire every named value in the calling scope, retaining the precise type of each key. */
export function load<const T extends Entries>(entries: T, options?: Batch): Effect.Effect<Values<T>, LoadError, Store | Scope.Scope> {
  const pairs = Object.entries(entries)
  return Effect.map(batch(pairs.map(([, ref]) => ref), options), values =>
    Object.freeze(Object.fromEntries(pairs.map(([key], i) => [key, values[i]]))) as Values<T>)
}

/** Keep these resources leased for the calling scope. */
export const preload = (refs: readonly Any[], options?: Batch) => Effect.asVoid(batch(refs, options))
/** Warm the idle cache without retaining a lease after the batch completes. */
export const prefetch = (refs: readonly Any[], options?: Batch) => Effect.scoped(preload(refs, options))
