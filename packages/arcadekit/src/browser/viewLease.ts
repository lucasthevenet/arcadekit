import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import type * as Fiber from "effect/Fiber"
import * as Scope from "effect/Scope"

interface Source<R, P> {
  readonly load?: Effect.Effect<unknown, P, R | Scope.Scope>
}

/**
 * Entry participates in the scene's own transaction. Later presentation-only
 * swaps are interruptible, and publish only when observed on a live frame.
 */
export function lease<T extends Source<R, P>, R, P>(initial: T | undefined) {
  return Effect.gen(function*() {
    const owner = yield* Effect.scope
    let scope: Scope.Closeable | undefined
    let assets: unknown
    if (initial?.load) {
      scope = yield* Scope.fork(owner)
      assets = yield* Scope.provide(initial.load, scope)
    }
    let current = initial
    let pending: { part: T; scope: Scope.Closeable; fiber: Fiber.Fiber<unknown, P> } | undefined
    let failed: T | undefined

    // A slow abort or finalizer must not block the next frame. The owner joins it on stop.
    const retire = (child: Scope.Closeable) => Effect.forkIn(Scope.close(child, Exit.void), owner, {
      startImmediately: true, uninterruptible: true
    })

    function* select(part: T | undefined) {
      if (pending && pending.part !== part) {
        yield* retire(pending.scope)
        pending = undefined
      }
      if (failed && part === failed) return
      failed = undefined
      if (current === part) return
      let next: Scope.Closeable | undefined
      let value: unknown
      if (part?.load) {
        if (!pending) {
          const scope = yield* Scope.fork(owner)
          const load = Scope.provide(part.load, scope).pipe(Effect.interruptible)
          pending = { part, scope, fiber: yield* Effect.forkIn(load, scope, { startImmediately: true }) }
        }
        const result = pending.fiber.pollUnsafe()
        if (!result) return
        next = pending.scope
        pending = undefined
        if (Exit.isFailure(result)) {
          failed = part
          yield* retire(next)
          yield* Effect.logWarning("Could not replace scene view", result.cause)
          return
        }
        value = result.value
      }
      if (scope) yield* retire(scope)
      current = part
      assets = value
      scope = next
    }

    return {
      get part() { return current },
      get assets() { return assets },
      select
    }
  })
}
