import type { Effect, Scope } from "effect"
import type { Closed, Root, Services } from "./Browser.ts"
import type * as Input from "./Input.ts"
import type * as Player from "./Player.ts"
import type { Recording } from "./Replay.ts"
import type { Contract, InScope, Logic, Placement, RequirementsOf, Shape } from "./Scene.ts"

type Address<S extends Shape> = S["key"] extends undefined ? [] : [key: S["key"]]

/** Virtual devices plus a read-only look at any node. Time moves only through `tick`. */
export interface Story {
  readonly tick: (ticks?: number) => Effect.Effect<void>
  /** Hold a control on a seat until it is set again. Goes through the same routing as hardware. */
  readonly hold: <C extends Input.Control>(
    seat: Player.Seat, action: Input.Action<string, C>, value: Input.Value<Input.Action<string, C>>
  ) => Effect.Effect<void>
  /** Hold for one tick, release for one tick. */
  readonly press: (seat: Player.Seat, action: Input.Action<string, Input.Button>) => Effect.Effect<void>
  /** Press a physical button through the seat's bindings, for rebinding screens and buttons bound to two actions. */
  readonly tap: (seat: Player.Seat, source: Input.ButtonSource) => Effect.Effect<void>
  /** The model of a node, or `undefined` when it does not exist. */
  readonly model: <S extends Shape>(scene: Contract<S>, ...key: Address<S>) => Effect.Effect<S["model"] | undefined>
  /** What the node's `$.input` holds this tick. */
  readonly input: <S extends Shape>(scene: Contract<S>, ...key: Address<S>) =>
    Effect.Effect<{ readonly [K in keyof S["input"]]: Input.Value<S["input"][K]> } | undefined>
  readonly recording: <S extends Shape & { readonly tier: "simulation" }>(session: Contract<S>) =>
    Effect.Effect<Recording<S["name"]>>
  readonly checkpoint: (session: Contract<Shape & { readonly tier: "simulation" }>) => Effect.Effect<string>
}

/** Run a whole application headless. Views are evaluated for the children they place and nothing is painted. */
export declare function run<S extends Root>(
  screen: S & Closed<RequirementsOf<S>>, options?: { readonly seats?: number; readonly seed?: number }
): Effect.Effect<Story, never, Services<RequirementsOf<S>> | Scope.Scope>

/** A scene in scope whose shared value is fixed: a map of members for a collection. Messages sent to it are recorded. */
export interface Stub<out Name extends string> { readonly name: Name }
type Stubbed<T> = T extends Stub<infer Name> ? InScope<Name> : never
export declare function stub<S extends Shape>(
  scene: Contract<S>, shared: S["key"] extends undefined ? S["shares"] : ReadonlyMap<S["key"], S["shares"]>
): Stub<S["name"]>

/** Run one simulation scene alone, with stubs for what its ancestors would provide. */
export declare function scene<S extends Shape & { readonly tier: "simulation" }, U, B, R, const T extends readonly Stub<string>[]>(
  logic: Logic<S, U, B, R>,
  options: Placement<S> & { readonly stubs: T; readonly seed?: number }
    & Closed<Exclude<R, Stubbed<T[number]>>>
): Effect.Effect<Story, never, Services<Exclude<R, Stubbed<T[number]>>> | Scope.Scope>
