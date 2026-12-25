/**
 * One tree of scenes. A contract is the key other modules reach a scene by, `.logic` gives it its rules, and a view
 * draws it.
 *
 * `simulation` declares a contract of the replicated simulation and `local` one of this machine's presentation.
 * `optional` marks a dependency that may be missing, and `child` selects one.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Scene, Session } from "arcadekit"
 *
 * const Counter = Scene.simulation({ name: "Counter", model: Schema.Struct({ ticks: Schema.Int }) })
 * const CounterLogic = Counter.logic({ init: () => ({ ticks: 0 }), step: $ => $.evolve({ ticks: n => n + 1 }) })
 *
 * export const count = Effect.gen(function*() {
 *   const session = yield* Session.run(Session.local(CounterLogic))
 *   yield* session.tick()
 *   return session.model(Counter)!.ticks
 * })
 * ```
 */
export { child, local, many, optional, simulation } from "./internal/kernel/contract.js"
export type {
  AnyContract, AnyLogic, Closed, Context, Contract, Dependency, InScope, Logic, Options, Optional, Picks, Placement,
  Provides, Reader, RequirementsOf, ServicesOf, SessionReader, Shape, ShapeOf, ShapeOfLogic, Step, Tier
} from "./internal/kernel/contract.js"
