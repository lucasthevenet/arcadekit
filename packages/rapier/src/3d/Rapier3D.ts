import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import type * as Scope from "effect/Scope"
import { Phase, System } from "arcadekit/ecs"
import { Physics } from "arcadekit/physics"
import { Body, Physics3D } from "arcadekit/physics/3d"
import { runtime } from "../internal/runtime.js"
import { bodies } from "./internal/rows.js"

/** The 3D solver could not be loaded or initialized. Check the installed `@dimforge/rapier3d-compat` version. */
export class InitializationError extends Data.TaggedError("Rapier3DInitializationError")<{
  readonly cause: unknown
}> {}

/** A physics plan for `World.define`, with the layer that runs its solver. */
export interface Definition extends Physics3D.Integration {
  /** Loads the solver and keeps it running while the program that is given this layer runs. */
  readonly layer: Layer.Layer<never, InitializationError>
}

/**
 * Describe the physics of a world without loading the solver.
 *
 * Declare the definition, and the scenes and views that use it, at the top of a module.
 * Provide `layer` to the program that calls `Session.run` or `Browser.run`. A scene that
 * starts, steps or queries its physics without the layer throws.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Scene, Session } from "arcadekit"
 * import { World } from "arcadekit/ecs"
 * import { Rapier3D } from "@arcadekit/rapier/3d"
 *
 * const physics = Rapier3D.define({ substeps: 2 })
 * const Drop = Scene.simulation({ name: "Drop", world: World.define(physics) })
 * const DropLogic = Drop.logic({ init: () => ({}) })
 *
 * const program = Effect.gen(function*() {
 *   const game = Session.run(Session.local(DropLogic))
 *   yield* game.tick()
 * })
 * export const run = program.pipe(Effect.provide(physics.layer))
 * ```
 */
export function define(options: Physics3D.Options = {}): Definition {
  const config = Physics3D.define(options)
  const { frame, advance, open } = runtime(
    config, { name: "Physics3D.Frame", dimension: 3, schema: Body.schema },
    async () => {
      const engine = await import("./internal/engine.js")
      return engine.native(config)
    }
  )
  const step = System.define("Rapier3D", {
    phase: Phase.physics, query: bodies, write: { frame }
  }).make(({ rows, dt, resources }) => {
    const next = advance(resources.frame, rows, dt)
    resources.frame = next
  })
  const solver = Effect.acquireRelease(
    Effect.tryPromise({ try: open, catch: cause => new InitializationError({ cause }) }),
    release => Effect.sync(release)
  )
  return Object.freeze({
    frame, components: Object.freeze(Object.values(Body.parts)),
    resources: Object.freeze([frame] as const), systems: Object.freeze([Physics.withContacts(step, frame, Physics3D.Contact)]),
    layer: Layer.effectDiscard(solver)
  })
}

/**
 * Acquire a running solver in the current scope. Each run owns its own solver and queue.
 * Use `define` unless the program has to choose the physics while it runs.
 */
export function make(options: Physics3D.Options = {}): Effect.Effect<Physics3D.Integration, InitializationError, Scope.Scope> {
  const config = Physics3D.define(options)
  return Effect.suspend(() => {
    const physics = define(config)
    return Effect.as(Layer.build(physics.layer), physics)
  })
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
