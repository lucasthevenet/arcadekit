import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { Physics2D } from "arcadekit/physics/2d"

/** The 2D solver could not be loaded or initialized. Check the installed `@dimforge/rapier2d-compat` version. */
export class InitializationError extends Data.TaggedError("RapierInitializationError")<{
  readonly cause: unknown
}> {}

// The solver is a large WASM module, so it loads with the layer and not with this file.
async function load() {
  const engine = await import("./internal/engine.js")
  return engine.start()
}

/**
 * Run the 2D physics of a program with Rapier.
 *
 * Provide it once, where the program runs. It serves every world made with `Physics2D.define`, whatever its settings.
 * The solver loads when the program starts and is freed when the program ends.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Entity, Scene, Session } from "arcadekit"
 * import { Body, Shape, Physics2D } from "arcadekit/physics/2d"
 * import { Rapier2D } from "@arcadekit/rapier/2d"
 *
 * const Ball = Entity.make("Ball", { has: Body.parts(Body.dynamic({ shape: Shape.circle(1) })) })
 * const Drop = Scene.simulation({ name: "Drop", entities: [Ball], systems: [Physics2D.define({ substeps: 2 })] })
 * const DropLogic = Drop.logic({ init: $ => { $.world.spawn(Ball, { pose: { x: 0, y: 9 } }) } })
 *
 * const program = Effect.gen(function*() {
 *   const game = yield* Session.run(Session.local(DropLogic))
 *   yield* game.tick()
 * })
 * export const run = program.pipe(Effect.provide(Rapier2D.layer))
 * ```
 *
 * @category Layers
 * @since 1.0.0-alpha.0
 */
export const layer: Layer.Layer<Physics2D.Engine, InitializationError> = Layer.effect(Physics2D.Engine, Effect.map(
  Effect.acquireRelease(
    Effect.tryPromise({ try: load, catch: cause => new InitializationError({ cause }) }),
    ({ close }) => Effect.sync(close)
  ),
  ({ solver }) => solver
))
