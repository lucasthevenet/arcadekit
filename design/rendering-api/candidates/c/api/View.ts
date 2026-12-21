/**
 * Views draw one committed state. They may place the children their logic declared, and may
 * declare local scenes of their own with `of`. A placement never carries input: controls follow the tree.
 */
import type { Effect, Scope } from "effect"
import type { KeyValueStore } from "effect/persistence"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import type { Player } from "./unchanged.ts"
import type * as Scene from "./Scene.ts"

/** `Placed` is a screen the parent's logic already declared. `Declared` starts a local scene here. */
export interface Placement<out K extends string, out D extends Scene.Spec, out R, out Mode extends "at" | "of"> {
  readonly kind: K
  readonly draws: D
  readonly mode: Mode
  readonly "~R": R
}
type AnyPlacement<K extends string = string> = Placement<K, Scene.Spec, unknown, "at" | "of">

/** A screen placed bare draws its scene, or every instance of a keyed scene. */
export interface Screen<K extends string, D extends Scene.Spec, R> extends Placement<K, D, R, "at"> {
  readonly at: Scene.Keyed<D> extends true ? (key: Scene.Key<D>) => Placement<K, D, R, "at"> : never
  /** Local scenes only. The instance lives while this view keeps returning it. */
  readonly of: D extends { local: true } ? (...args: Scene.Args<D, {}>) => Placement<K, D, R, "of"> : never
}

export interface NotAChild<Name extends string> { readonly "~not declared by this scene's logic": Name }
export interface AlreadyDeclared<Name extends string> { readonly "~already declared by this scene's logic": Name }
type Fits<P extends AnyPlacement, Has extends string> = `${P["draws"]["name"]}?` extends Has
  ? P["mode"] extends "of" ? AlreadyDeclared<P["draws"]["name"]> : unknown
  : P["mode"] extends "at" ? NotAChild<P["draws"]["name"]> : unknown

/** A view of a simulation can only submit player messages. A local scene's view sends its own. */
type Submits<D extends Scene.Spec> = D extends { local: true } ? Scene.Sent<D> : Scene.Authorized<D>

interface Helper<D extends Scene.Spec, U extends readonly Scene.Use[]> extends Scene.Reads<U> {
  readonly key: Scene.Key<D>
  readonly props: Scene.Props<D>
  /** Everyone in the simulation. */
  readonly players: readonly Player.Id[]
  /** The players sitting at this machine. */
  readonly seats: readonly Player.Id[]
}

// ── HTML ────────────────────────────────────────────────────────────────────

export type HtmlHelper<D extends Scene.Spec, U extends readonly Scene.Use[], Has extends string> =
  Omit<View.WithTags<Submits<D>, Scene.Props<D>, Html.Elements>, "props"> & Helper<D, U> & {
    readonly place: <P extends AnyPlacement<"html" | "canvas">>(what: P & Fits<P, Has>) => View.Child<Submits<D>, P["~R"]>
    /** One canvas painted from this scene and its children. */
    readonly canvas: <A extends Painting>(
      options: { readonly label: string; readonly size: readonly [number, number] },
      paint: (c: CanvasHelper<D, U, Has>) => A
    ) => View.Child<never, Painted<A>>
  }

interface Host<K extends string, Content> {
  scene<D extends Scene.Spec, U extends readonly Scene.Use[], Has extends string, R>(logic: Scene.Logic<D, U, Has, R>): {
    make<A extends Content>(options: {
      readonly view: (h: K extends "html" ? HtmlHelper<D, U, Has> : CanvasHelper<D, U, Has>, model: Scene.Model<D>) => A
    }): Screen<K, D, Scene.Discharge<R | (K extends "html" ? View.Requirements<A> : Painted<A>), D["name"] | `${D["name"]}?` | Has>>
  }
}

export declare const Browser: Host<"html", View.Content<never, unknown> | View.Content<unknown, unknown>> & {
  /** Run the app with this many local seats. Bindings persist in the `KeyValueStore`. */
  readonly run: <D extends Scene.Spec, R>(
    screen: Placement<string, D, R, "at"> & Scene.Mountable<R>, props: Scene.Props<D>, target: Element, options?: { readonly seats?: number }
  ) => Effect.Effect<void, unknown, Exclude<R, Scope.Scope> | KeyValueStore.KeyValueStore>
}

// ── Canvas (the drawing vocabulary is abridged, it does not change) ─────────

export interface Paint<out R = never> { readonly "~paint": true; readonly "~R": R }
export type Painting = Paint<unknown> | null | false | readonly Painting[]
type Painted<A> = A extends Paint<infer R> ? R : A extends readonly (infer E)[] ? Painted<E> : never

export interface CanvasHelper<D extends Scene.Spec, U extends readonly Scene.Use[], Has extends string> extends Helper<D, U> {
  readonly place: <P extends AnyPlacement<"canvas">>(what: P & Fits<P, Has>) => Paint<P["~R"]>
  /** Interpolate a number between the previous and the current commit. */
  readonly lerp: (select: (model: Scene.Model<D>) => number) => number
  readonly camera: <const C extends readonly Painting[]>(key: string, at: { readonly x: number; readonly y: number }, ...children: C) => Paint<Painted<C>>
  readonly circle: (key: string, props: { readonly x: number; readonly y: number; readonly radius: number; readonly fill: string }) => Paint
  readonly rect: (key: string, props: { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly fill: string }) => Paint
  readonly text: (key: string, props: { readonly x: number; readonly y: number; readonly value: string; readonly fill: string }) => Paint
}

export declare const Canvas: Host<"canvas", Painting>
