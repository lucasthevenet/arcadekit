import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Scope from "effect/Scope"
import * as ScopedRef from "effect/ScopedRef"

/**
 * A view owns its frame loop and input listeners for its whole lifetime.
 * Read current() at dispatch or draw time. Only the published session gets input.
 * A particular UI can require its own narrowly typed S, e.g. a player handle.
 */
export type View<S, E = never, R = never> =
  (current: () => S | undefined) => Effect.Effect<void, E, R | Scope.Scope>

export interface Viewport<S> {
  /** Acquire in a private scope. Preserve the old session on failed preparation. */
  readonly show: <T extends S, E, R>(
    acquire: Effect.Effect<T, E, R>
  ) => Effect.Effect<T, E, Exclude<R, Scope.Scope>>
}

/** Mount a view once. Calls to show serialize and keep the published session live while the next one prepares. */
export function viewport<S, E, R>(
  mount: View<S, E, R>
): Effect.Effect<Viewport<S>, E, Scope.Scope | R> {
  return Effect.gen(function*() {
    const active = yield* ScopedRef.make<() => S | undefined>(() => () => undefined)
    yield* mount(() => ScopedRef.getUnsafe(active)())

    // A caller may live outside this scope. Stop all in-flight and queued shows
    // before releasing the view or its last generation.
    const pending = yield* Scope.fork(yield* Effect.scope)
    function show<T extends S, F, R2>(acquire: Effect.Effect<T, F, R2>) {
      const replace = Effect.gen(function*() {
        let ready!: T
        yield* ScopedRef.set(active, Effect.gen(function*() {
          // A slow join must be cancellable even inside ScopedRef's protected swap.
          ready = yield* Effect.interruptible(acquire)
          let live = true
          yield* Effect.addFinalizer(() => Effect.sync(() => { live = false }))
          return () => live ? ready : undefined
        }))
        return ready
      })
      return Effect.acquireUseRelease(
        Effect.forkIn(replace, pending), Fiber.join, fiber => Fiber.interrupt(fiber)
      )
    }
    return { show }
  })
}

/** The one-session case. The caller still decides how to provide and run the Effect. */
export function play<S, E, R, A, E2, E3, R2>(
  view: View<S, E, R>,
  acquire: Effect.Effect<S & { readonly awaitExit: Effect.Effect<A, E2> }, E3, R2>
) {
  return Effect.scoped(Effect.gen(function*() {
    const screen = yield* viewport(view)
    const session = yield* screen.show(acquire)
    return yield* session.awaitExit
  }))
}
