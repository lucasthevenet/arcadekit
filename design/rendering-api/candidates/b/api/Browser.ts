import type { Effect } from "effect"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import type * as Player from "./Player.ts"
import type * as Scene from "./Scene.ts"

/** A view of one scene. `R` is what the local scenes it mounts still need. */
export interface Screen<out L extends Scene.AnyLogic, out R> {
  readonly "~arcadekit/Screen": { readonly Logic: L; readonly Requires: R }
}
type AnyScreen<L extends Scene.AnyLogic> = Screen<L, unknown>
type LogicIn<S extends AnyScreen<Scene.AnyLogic>> = S["~arcadekit/Screen"]["Logic"]
type RequiredBy<S extends AnyScreen<Scene.AnyLogic>> = S["~arcadekit/Screen"]["Requires"]
type KeyArg<K> = [K] extends [never] ? [] : [key: K]

interface Placement<L extends Scene.AnyLogic> extends Scene.Reader<Scene.TypesOf<L>["Realm"], Scene.ScopeOf<L>> {
  readonly key: Scene.TypesOf<L>["Key"]
  readonly roster: Scene.Self<Scene.TypesOf<L>>["roster"]
  /** The players seated at this machine. Views of a shared screen draw one pane for each. */
  readonly viewers: readonly Player.Id[]
  /** Fraction of a tick since the last committed state, for interpolation. */
  readonly alpha: number
  /** Show a child the logic selected. Null when it is not there. */
  readonly place: <S extends AnyScreen<Scene.Placed<L>>>(screen: S, ...key: KeyArg<Scene.TypesOf<LogicIn<S>>["Key"]>) =>
    View.Child<never, RequiredBy<S>> | null
  /** Declare a local scene right here. It lives as long as the view keeps it and never enters a checkpoint. */
  readonly mount: <S extends AnyScreen<Scene.AnyLogic<"local">>, W extends Player.Seat = never>(
    screen: S, options: Scene.StartOptions<LogicIn<S>, W>
  ) => View.Child<never, Scene.StartRequirements<LogicIn<S>, W> | RequiredBy<S>>
}

export type Helper<L extends Scene.AnyLogic> =
  View.WithTags<Scene.ViewMessage<Scene.TypesOf<L>>, Scene.TypesOf<L>["Props"], Html.Elements> & Placement<L>

/**
 * Draw a scene. The function sees the committed model, shared state in scope and nothing it can change.
 * Requirements of mounted scenes are met by this scene and its children, then by the scenes above.
 */
export declare const view: <L extends Scene.AnyLogic, A extends View.Content<Scene.ViewMessage<Scene.TypesOf<L>>, any>>(
  logic: L, render: (h: Helper<L>, model: Scene.TypesOf<L>["Model"]) => A
) => Screen<L, Exclude<View.Requirements<A>, Scene.Supplies<L>>>

/** Mount a root and drive it. A scene nothing provides, or controls nothing binds, stays in `R`. */
export declare const run: <L extends Scene.AnyLogic<"local">, R>(
  screen: Screen<L, R>, options: { readonly target: Element; readonly seats: number } & Scene.PropsArg<L>
) => Effect.Effect<void, never, Scene.Requirements<L> | R>
