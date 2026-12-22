import type { Cause, Effect } from "effect"
import type { Closed } from "./Browser.ts"
import type { Logic, Shape } from "./Scene.ts"

/** Seed, props, roster changes and one frame per player per tick, taken after local routing: all a session consumed. */
export interface Recording<out Name extends string = string> {
  readonly scene: Name
  readonly ticks: number
}
export interface Final { readonly checkpoint: string }
export interface Diverged extends Cause.YieldableError { readonly _tag: "Diverged"; readonly tick: number }

/**
 * Re-run a simulation from its recording. It needs the logic only: no view, local scene or device, and no services,
 * because a simulation starts no effects.
 */
export declare function run<S extends Shape & { readonly tier: "simulation" }, U, B, R>(
  logic: Logic<S, U, B, R> & Closed<R>, recording: Recording<NoInfer<S["name"]>>
): Effect.Effect<Final, Diverged>
