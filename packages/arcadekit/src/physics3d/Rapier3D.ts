import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Physics3D from "./Physics3D.js"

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

export const layer = (options: Physics3D.Options = {}) => Layer.effect(Physics3D.Engine, make(options))
