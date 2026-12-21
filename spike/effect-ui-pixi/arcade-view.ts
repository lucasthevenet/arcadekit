// Throwaway spike, round 3: canvas views. A view is a pure drawing of one scene into one Pixi root.
// It has no Model, Commands or queries. effect/ui reconciles its tree, but the author never programs against effect/ui.
import type { Scene } from "arcadekit"
import type { Presentation } from "arcadekit/ui"
import type { View as Ui } from "effect/ui"
import * as Pixi from "./pixi-ui.ts"
import { scene } from "./arcade-pixi.ts"

export type { CircleProps, RectProps, TextProps } from "./pixi-ui.ts"
export type Size = readonly [number, number]

declare const NodeId: unique symbol
/**
 * A Pixi drawing node. Opaque on purpose: effect/ui's View.Element and View.Child carry no vocabulary,
 * so an HTML element would fit a Pixi layer and a Pixi rect would fit a div. This type fits neither.
 */
export interface Node<out Msg, out R = never> {
  readonly [NodeId]: { readonly msg: () => Msg; readonly r: () => R }
}
export type Input<Msg, R = never> = Node<Msg, R> | false | null | undefined | ReadonlyArray<Input<Msg, R>>
export type Requirements<A> = A extends Node<any, infer R> ? R : A extends ReadonlyArray<infer E> ? Requirements<E> : never

// The only casts on this side: a node is round 2's View.Element record at runtime.
const node = <M, R>(element: Ui.Element<M, R>) => element as unknown as Node<M, R>
const inputs = <M, R>(children: ReadonlyArray<Input<M, R>>) => children as unknown as ReadonlyArray<Ui.Input<M, R>>

export const rect = (key: string, props: Pixi.RectProps): Node<never> => node(Pixi.rect(key, props))
export const circle = (key: string, props: Pixi.CircleProps): Node<never> => node(Pixi.circle(key, props))
export const text = (key: string, props: Pixi.TextProps): Node<never> => node(Pixi.text(key, props))
const group = (make: typeof Pixi.layer) =>
  <M = never, R = never>(key: string, ...children: ReadonlyArray<Input<M, R>>): Node<M, R> => node(make(key, ...inputs(children)))
export const stage = group(Pixi.stage)
/** A stacking context: its children never interleave with a sibling layer's. */
export const layer = group(Pixi.layer)
export const container = group(Pixi.container)
/** A container whose handlers get game keys while it is drawn and its viewport has no modal overlay. */
export const on = <M, R = never>(key: string, handlers: Pixi.Handlers<M>, ...children: ReadonlyArray<Input<M, R>>): Node<M, R> =>
  node(Pixi.on(key, handlers, ...inputs(children)))

declare const ViewId: unique symbol
/** A Pixi view of a scene with spec `D`. Placed by a parent view's `h.children`, or at the root of a viewport. */
export interface View<D extends Scene.Spec, out R = never> {
  readonly kind: "pixi"
  readonly [ViewId]?: { readonly spec: (spec: D) => D; readonly r: () => R }
}
/** A view with a logical size. Only these go in a viewport. */
export interface Sized<D extends Scene.Spec, out R = never> extends View<D, R> {
  readonly size: Size
}

type ChildScene<D extends Scene.Spec, N extends keyof Scene.Bindings<D>> = Extract<Scene.Bindings<D>[N], { scene: Scene.Any }>["scene"]
type Place<C extends Scene.Any, M> = (<R>(view: View<C["spec"], R>) => Node<M, R> | null) & {
  readonly active: boolean
  readonly status: Scene.Status | undefined
}

/** Everything a drawing gets. No Model, no update, no Commands. */
export interface Draw<D extends Scene.Spec> {
  readonly props: Scene.Props<D>
  readonly alpha: number
  readonly lerp: (read: (model: Scene.Model<D>) => number) => number
  readonly children: { readonly [N in keyof Scene.Bindings<D>]-?: Place<ChildScene<D, N>, Scene.Intent<D>> }
}

type Drawing<D extends Scene.Spec, A> = (h: Draw<D>, model: Scene.Model<D>) => A
type Component = Presentation.Screen<"pixi", Scene.Any, never, Pixi.Elements>["component"]
const components = new WeakMap<View<any, unknown>, Component>()

/** The Pixi root component behind a view. Only the viewport mounts it. */
export const componentOf = (view: View<any, unknown>): Component => components.get(view)!

/** Bind a Pixi view to a scene. `size` makes it a root that a viewport can show. */
export function view<L extends Scene.Any>(logic: L) {
  type D = L["spec"]
  const base = scene(logic)
  function make<A extends Input<Scene.Intent<D>, any>>(options: { readonly size: Size; readonly draw: Drawing<D, A> }): Sized<D, Requirements<A>>
  function make<A extends Input<Scene.Intent<D>, any>>(options: { readonly draw: Drawing<D, A> }): View<D, Requirements<A>>
  function make(options: { readonly size?: Size; readonly draw: Drawing<D, Input<Scene.Intent<D>, unknown>> }): View<D, unknown> | Sized<D, unknown> {
    const screen = base.make({
      // Object.create returns any: the helper is Presentation's, with the interpolation slot lifted to the top.
      view: (h, model) => options.draw(Object.create(h, { alpha: { value: h.viewport.alpha }, lerp: { value: h.viewport.lerp } }), model) as unknown as
        Ui.Content<Scene.Intent<D>, never>
    })
    // At runtime the view is Presentation's screen, so `h.children` in a parent view places it unchanged.
    const result = options.size ? { ...screen, size: options.size } : screen
    components.set(result, screen.component)
    return result
  }
  return { make }
}
