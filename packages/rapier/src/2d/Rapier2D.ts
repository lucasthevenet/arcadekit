import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { Physics2D } from "arcadekit/physics/2d"

/** The 2D solver could not be loaded or initialized. Check the installed `@dimforge/rapier2d-compat` version. */
export class InitializationError extends Data.TaggedError("RapierInitializationError")<{
  readonly cause: unknown
}> {}

/** Acquire once around scene construction and play. Each scope owns its own solver and queue. */
export function make(options: Physics2D.Options = {}) {
  const config = Physics2D.define(options)
  const acquire = Effect.tryPromise({
    try: async () => {
      const engine = await import("./internal/engine.js")
      return engine.open(config)
    },
    catch: cause => new InitializationError({ cause })
  })
  return Effect.map(
    Effect.acquireRelease(acquire, instance => Effect.sync(instance.close)),
    instance => instance.api
  )
}

/**
 * Provide `Physics2D.Engine` for the lifetime of the program using this layer.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Physics2D } from "arcadekit/physics/2d"
 * import { Rapier2D } from "@arcadekit/rapier/2d"
 *
 * const program = Effect.gen(function*() {
 *   const engine = yield* Physics2D.Engine
 *   return engine.frame.name
 * })
 * export const run = program.pipe(Effect.provide(Rapier2D.layer({ substeps: 2 })))
 * ```
 */
export const layer = (options: Physics2D.Options = {}) => Layer.effect(Physics2D.Engine, make(options))
