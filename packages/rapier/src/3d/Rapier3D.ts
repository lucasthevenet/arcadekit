import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { Physics3D } from "arcadekit/physics/3d"

/** The 3D solver could not be loaded or initialized. Check the installed `@dimforge/rapier3d-compat` version. */
export class InitializationError extends Data.TaggedError("Rapier3DInitializationError")<{
  readonly cause: unknown
}> {}

// The solver is a large WASM module, so it loads with the layer and not with this file.
async function load() {
  const engine = await import("./internal/engine.js")
  return engine.start()
}

/**
 * Run the 3D physics of a program with Rapier.
 *
 * Provide it once, where the program runs. It serves every game with a `Body3D` and every world made with
 * `Physics3D.define`, whatever their settings.
 * The solver loads when the program starts and is freed when the program ends.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Session } from "arcadekit"
 * import { Body, Body3D, Shape } from "arcadekit/physics/3d"
 * import { Rapier3D } from "@arcadekit/rapier/3d"
 *
 * class Ball extends Node.Service<Ball>()("Ball", {
 *   make: Effect.fnUntraced(function*() {
 *     const body = yield* Body3D.make(Body.dynamic({ shape: Shape.sphere(0.5) }), { x: 0, y: 5, z: 0 })
 *     return { pose: body.pose.get }
 *   })
 * }) {}
 *
 * const program = Effect.gen(function*() {
 *   const session = yield* Session.run(Session.local(Node.simulation(Ball)))
 *   yield* session.tick()
 *   return yield* session.read(ball => ball.pose)
 * })
 * export const run = program.pipe(Effect.provide(Rapier3D.layer))
 * ```
 *
 * @category Layers
 * @since 1.0.0-alpha.0
 */
export const layer: Layer.Layer<Physics3D.Engine, InitializationError> = Layer.effect(Physics3D.Engine, Effect.map(
  Effect.acquireRelease(
    Effect.tryPromise({ try: load, catch: cause => new InitializationError({ cause }) }),
    ({ close }) => Effect.sync(close)
  ),
  ({ solver }) => solver
))
