import type { Effect, Scope } from "effect"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import type * as Input from "./Input.ts"
import type * as Player from "./Player.ts"
import type {
  Contract, InScope, Logic, LogicIn, Placement, Provides, Reader, RequirementsOf, SelectedNames, Shape, ShapeOfLogic
} from "./Scene.ts"

/** A logic with its view. */
export interface Screen<out L, out R = never> {
  readonly logic: L
  readonly "~arcadekit/Requirements"?: (_: never) => R
}
type LocalScreen<S extends Shape, U, B, R> = Screen<Logic<S & { readonly tier: "local" }, U, B, unknown>, R>

/** A view may send its own scene what any outsider may: every message when local, player messages otherwise. */
type Sends<S extends Shape> = S["tier"] extends "local" ? S["message"] : S["submits"]

/** Draw a child selected by logic. It is absent, not hidden, when logic did not select it. */
type Place<V> = <R>(screen: Screen<LogicIn<V>, R>, ...options: V extends readonly unknown[]
  ? [options?: { readonly key: ShapeOfLogic<LogicIn<V>>["key"] }] : []) => View.Child<never, R>

export interface AlreadySelected<Name> { readonly "Logic already selects this scene. Draw it with h.children": Name }

export type Helper<S extends Shape, U, B> = View.WithTags<Sends<S>, S["props"], Html.Elements> & Reader<U> & {
  readonly key: S["key"]
  /** The stations of this machine and the roster member each one plays. */
  readonly seats: readonly { readonly seat: Player.Seat; readonly player: Player.Id }[]
  /** Children selected by logic, by name. */
  readonly children: { readonly [K in keyof B]-?: Place<B[K]> }
  /** Declare a local child here. It lives while the view keeps placing it under the same parent and key. */
  readonly place: <C extends Shape, U2, B2, R>(
    screen: LocalScreen<C, U2, B2, R> & (C["name"] extends SelectedNames<B> ? AlreadySelected<C["name"]> : unknown),
    ...options: {} extends Placement<C> ? [options?: Placement<C>] : [options: Placement<C>]
  ) => View.Child<never, R>
}

/** Give a logic an HTML view. Canvas, WebGL and native hosts differ only in the elements of `h`. */
export declare function scene<S extends Shape, U, B, R>(logic: Logic<S, U, B, R>): {
  readonly make: <A extends View.Content<Sends<S>, any>>(options: {
    readonly view: (h: Helper<S, U, B>, model: S["model"]) => A
  }) => Screen<Logic<S, U, B, R>, R | Exclude<View.Requirements<A>, Provides<S, B>>>
}

/** What the host itself puts above the root. */
type Hosted = InScope<"Bindings"> | Scope.Scope
export interface OutOfScope<Name> { readonly "No ancestor provides the scene": Name }
/** Every scene requirement must be met inside the tree. */
export type Closed<R> = [Extract<Exclude<R, Hosted>, InScope<any>>] extends [never] ? unknown
  : OutOfScope<Exclude<R, Hosted> extends infer I ? I extends InScope<infer N> ? N : never : never>
export type Services<R> = Exclude<R, Hosted>

/** The root of an application is a local scene. */
export type Root = Screen<{ readonly contract: Contract<Omit<Shape, "tier"> & { readonly tier: "local" }> }, unknown>

/** Mount an application. */
export declare function run<S extends Root>(
  screen: S & Closed<RequirementsOf<S>>, element: Element
): Effect.Effect<void, never, Services<RequirementsOf<S>> | Input.BindingStore>

