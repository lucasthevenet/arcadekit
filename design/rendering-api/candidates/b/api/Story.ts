import type { Effect, Schema, Scope } from "effect"
import type * as Controls from "./Controls.ts"
import type * as Player from "./Player.ts"
import type * as Scene from "./Scene.ts"

type Types<C extends Scene.Any> = C["~arcadekit/Scene"]
type KeyArg<C extends Scene.Any> = [Types<C>["Key"]] extends [never] ? [] : [key: Types<C>["Key"]]

/** The focus-resolved controls and player messages of every tick, plus the seed and roster changes. */
export interface Recording<out Name extends string> {
  readonly scene: Name
  readonly ticks: number
}
export declare const Recording: Schema.Codec<Recording<string>>

/** One running simulation, addressed by its root contract. */
export interface Simulation<C extends Scene.Any> {
  readonly tick: number
  /** What the simulation received from this player on the last tick, after local focus. */
  readonly input: <A extends Controls.Actions>(
    controls: { readonly "~arcadekit/Controls": { readonly Self: unknown; readonly Actions: A } }, player: Player.Id
  ) => Controls.Sample<A>
  /** The last confirmed state. */
  readonly checkpoint: string
  readonly recording: Recording<C["key"]>
}

/** A headless run of the logic tree. No view exists, so nothing mounted by a view exists either. */
export interface Story {
  readonly tick: (count?: number) => Effect.Effect<void>
  /** Press, run one local tick, then release. */
  readonly press: (seat: Player.Seat, action: Controls.Action<unknown, Controls.Trigger>) => Effect.Effect<void>
  /** Set a continuous action until it is set again. */
  readonly hold: <K extends Controls.Hold | Controls.Axis>(
    seat: Player.Seat, action: Controls.Action<unknown, K>, value: K extends Controls.Axis ? number : boolean
  ) => Effect.Effect<void>
  /** Shared state of a scene anywhere in the tree. Undefined when no such instance is running. */
  readonly read: <C extends Scene.Any>(scene: C, ...key: KeyArg<C>) => Effect.Effect<Types<C>["Shared"] | undefined>
  readonly simulation: <C extends Scene.Any<"simulation">>(scene: C) => Effect.Effect<Simulation<C>>
}

/** Controls need no bindings here: a story presses actions, not keys. Any other requirement can be a stub layer. */
export declare const open: <L extends Scene.AnyLogic, W extends Scene.OwnerOf<Scene.TypesOf<L>["Realm"]> = never>(
  logic: L, options: Scene.StartOptions<L, W> & { readonly seats: readonly Player.Seat[] }
) => Effect.Effect<Story, never, Exclude<Scene.StartRequirements<L, W>, { readonly Service: Controls.Bound }> | Scope.Scope>

/** Run a recording again from its seed. */
export declare const replay: <L extends Scene.AnyLogic<"simulation">>(
  logic: L, recording: Recording<NoInfer<Scene.TypesOf<L>["Name"]>>
) => Effect.Effect<{ readonly tick: number; readonly checkpoint: string }>
