import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { Physics3D } from "arcadekit/physics/3d"

/** The 3D solver could not be loaded or initialized. Check the installed `@dimforge/rapier3d-compat` version. */
export class InitializationError extends Data.TaggedError("Rapier3DInitializationError")<{
  readonly cause: unknown
}> {}

/** Acquire once around scene construction and play. Each scope owns its own solver and queue. */
export function make(options: Physics3D.Options = {}) {
  const config = Physics3D.define(options)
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
 * Provide `Physics3D.Engine` for the lifetime of the program using this layer.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Physics3D } from "arcadekit/physics/3d"
 * import { Rapier3D } from "@arcadekit/rapier/3d"
 *
 * const program = Effect.gen(function*() {
 *   const engine = yield* Physics3D.Engine
 *   return engine.frame.name
 * })
 * export const run = program.pipe(Effect.provide(Rapier3D.layer({ substeps: 2 })))
 * ```
 */
export const layer = (options: Physics3D.Options = {}) => Layer.effect(Physics3D.Engine, make(options))
