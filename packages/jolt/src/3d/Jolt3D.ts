import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { Physics3D } from "arcadekit/physics/3d"

/** The 3D solver could not be loaded or initialized. It needs WebAssembly with SIMD. */
export class InitializationError extends Data.TaggedError("Jolt3DInitializationError")<{
  readonly cause: unknown
}> {}

// The solver is a large WASM module, so it loads with the layer and not with this file.
async function load() {
  const engine = await import("./internal/engine.js")
  return engine.start()
}

/** Run the 3D physics of a program with Jolt. Provide it once, where the program runs. */
export const layer: Layer.Layer<Physics3D.Engine, InitializationError> = Layer.effect(Physics3D.Engine, Effect.map(
  Effect.acquireRelease(
    Effect.tryPromise({ try: load, catch: cause => new InitializationError({ cause }) }),
    ({ close }) => Effect.sync(close)
  ),
  ({ solver }) => solver
))
