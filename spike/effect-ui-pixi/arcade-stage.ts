// Throwaway spike, round 4: the layer as the only boundary (candidate 1). Each scene has one view, of one kind.
// A Pixi view draws one scene into the canvas. An Html view is an Effect UI view of one scene.
// The stage is the root: it stacks Pixi layers, then Html layers, over one canvas.
// The runtime is round 3's: the stage compiles to a Pixi view plus a screen whose viewport holds the Html layers.
import type { Scene } from "arcadekit"
import type { Presentation } from "arcadekit/ui"
import type { View as Ui } from "effect/ui"
import { Html as EffectHtml } from "effect/ui/html"
import * as V from "./arcade-view.ts"
import * as Screen from "./arcade-screen.ts"

type Spec = Scene.Spec
type NameOf<S extends Scene.Any> = S["spec"]["name"]
type ChildScene<D extends Spec, N extends keyof Scene.Bindings<D>> = Extract<Scene.Bindings<D>[N], { scene: Scene.Any }>["scene"]

declare const PixiViewId: unique symbol
/** A Pixi view of the scene named `Name`: a pure drawing, with no Model, Commands or queries. */
export interface PixiView<Name extends string, out R = never> {
  readonly kind: "pixi"
  readonly [PixiViewId]?: { readonly scene: (name: Name) => Name; readonly r: () => R }
}
declare const HtmlViewId: unique symbol
/** An Html view of the scene named `Name`: Effect UI, drawn in an Html layer. */
export interface HtmlView<Name extends string, out R = never> {
  readonly kind: "screen"
  readonly [HtmlViewId]?: { readonly scene: (name: Name) => Name; readonly r: () => R }
}

type Kind = "pixi" | "html"
type ViewOf<K extends Kind, Name extends string> = K extends "pixi" ? PixiView<Name, any> : HtmlView<Name, any>
/** What a placement returns: a node of the view's own kind, or null while the child is absent. */
export type Placed<View, M> = View extends PixiView<any, infer R> ? V.Node<M, R> | null
  : View extends HtmlView<any, infer R> ? Ui.Child<M, R> | null : never
/** `h.children.<name>`: place the child's view. Its kind decides which layers take the result. */
export type Place<Name extends string, M, K extends Kind> = (<View extends ViewOf<K, Name>>(view: View) => Placed<View, M>) & {
  readonly active: boolean
  readonly status: Scene.Status | undefined
}
type Children<D extends Spec, K extends Kind> = {
  readonly [N in keyof Scene.Bindings<D>]-?: Place<NameOf<ChildScene<D, N>>, Scene.Intent<D>, K>
}
type Frame<D extends Spec> = {
  readonly props: Scene.Props<D>
  readonly alpha: number
  readonly lerp: (read: (model: Scene.Model<D>) => number) => number
}

/** `h` in a Pixi view: the frame and child placement. Its nodes are module constructors, not tags on `h`. */
export type Draw<D extends Spec> = Frame<D> & { readonly children: Children<D, "pixi"> }
/** `h` in an Html view: Effect UI's Html helper and child placement. */
export type HtmlH<D extends Spec> = EffectHtml.H<Scene.Intent<D>> & { readonly props: Scene.Props<D>; readonly children: Children<D, "html"> }
/** `h` in the stage: both. A child's result fits only a layer of its view's kind. */
export type StageH<D extends Spec> = EffectHtml.H<Scene.Intent<D>> & Frame<D> & { readonly children: Children<D, Kind> }

// Layers. The stage is their only home.

export interface PixiLayer<out M, out R = never> {
  readonly _tag: "PixiLayer"
  readonly node: V.Node<M, R>
}
export interface HtmlLayer<out M, out R = never> {
  readonly _tag: "HtmlLayer"
  readonly name: string
  readonly modal: boolean
  readonly content: ReadonlyArray<Ui.Input<M, R>>
}
export type Layer<M, R = never> = PixiLayer<M, R> | HtmlLayer<M, R>
type Requirements<A> = A extends PixiLayer<any, infer R> ? R : A extends HtmlLayer<any, infer R> ? R
  : A extends ReadonlyArray<infer E> ? Requirements<E> : never

/** The arguments as written, with each one of the wrong kind replaced by a hint, so the error names the layer kind. */
type Fit<C, Ok, Hint extends string> = { readonly [K in keyof C]: C[K] extends Ok ? C[K] : Hint }
type PixiMsg<E> = E extends V.Node<infer M, any> ? M : E extends ReadonlyArray<infer X> ? PixiMsg<X> : never
type PixiReq<E> = E extends V.Node<any, infer R> ? R : E extends ReadonlyArray<infer X> ? PixiReq<X> : never
type HtmlMsg<E> = E extends Ui.ElementBuilder<infer M, any, any, any> ? M : E extends Ui.Element<infer M, any> ? M
  : E extends Ui.Child<infer M, any> ? M : E extends ReadonlyArray<infer X> ? HtmlMsg<X> : never
type HtmlReq<E> = E extends Ui.ElementBuilder<any, infer R, any, any> ? R : E extends Ui.Element<any, infer R> ? R
  : E extends Ui.Child<any, infer R> ? R : E extends ReadonlyArray<infer X> ? HtmlReq<X> : never

const pixiLayer = <const C extends ReadonlyArray<unknown>>(
  key: string, ...children: Fit<C, V.Input<any, any>, "Html content goes in an Html layer">
): PixiLayer<PixiMsg<C[number]>, PixiReq<C[number]>> =>
  // Fit leaves every argument as written once it type-checks.
  ({ _tag: "PixiLayer", node: V.layer(key, ...children as ReadonlyArray<V.Input<any, any>>) })
const htmlLayer = (modal: boolean) => <const C extends ReadonlyArray<unknown>>(
  name: string, ...content: Fit<C, Ui.Input<any, any>, "Pixi content goes in a Pixi layer">
): HtmlLayer<HtmlMsg<C[number]>, HtmlReq<C[number]>> =>
  ({ _tag: "HtmlLayer", name, modal, content: content as ReadonlyArray<Ui.Input<any, any>> })

type Misplaced = "Pixi layers draw under Html layers: move this layer above the first Html layer"
/** The layer list as written, with each Pixi layer that follows an Html layer replaced by an error. */
type Ordered<A extends readonly unknown[], Over extends boolean = false> = A extends readonly [infer First, ...infer Rest]
  ? readonly [First extends HtmlLayer<any, any> ? First : Over extends true ? Misplaced : First,
    ...Ordered<Rest, First extends HtmlLayer<any, any> ? true : Over>]
  : A

// Placement at runtime. A child placed in a pass of the other kind is null: its layer is dropped in that pass.

/** A view at runtime: Presentation's screen, which carries its scene. */
type Placeable = { readonly kind: string; readonly logic?: Scene.Any }
type Placer = ((view: Placeable) => unknown) & object
const named = new WeakMap<object, string>()

function children(base: object, accept: string) {
  return new Proxy({}, {
    get(_, name) {
      if (typeof name !== "string") return undefined
      // Presentation's placer for the binding: a function with the child's state on it.
      const place: Placer = Reflect.get(base, name)
      const only = (view: Placeable) => {
        if (view.kind !== accept) return null
        const node = place(view)
        // A modal is labelled with the scene it shows.
        if (node && typeof node === "object") named.set(node, view.logic?.spec.name ?? name)
        return node
      }
      return Object.assign(only, place)
    }
  })
}

/** The Pixi pass also builds the Html layers' content, then drops it, so the stage's `h` keeps its Html tags there. */
function withHtmlTags(base: object) {
  return new Proxy(base, {
    get: (target, key, receiver) => Object.hasOwn(EffectHtml.tags, key) ? EffectHtml.tags[key as string] : Reflect.get(target, key, receiver)
  })
}

declare const StageId: unique symbol
/** A stage: the root a page mounts. It holds the canvas and the Html layers over it. */
export interface Stage<Name extends string, out R = never> {
  readonly kind: "stage"
  readonly [StageId]?: { readonly scene: (name: Name) => Name; readonly r: () => R }
}
type Root = Presentation.Screen<"screen", Scene.WithChildren & Scene.Any, Screen.Viewports, EffectHtml.Elements>
const roots = new WeakMap<object, Root>()

export const Pixi = {
  rect: V.rect, circle: V.circle, text: V.text, container: V.container,
  /** A container whose handlers get game keys while it is drawn and no modal holds anything. */
  on: V.on,
  /** A canvas layer: a stacking context in the stage's one Pixi root. */
  layer: pixiLayer,
  /** Bind a Pixi view to a scene. */
  view<L extends Scene.Any>(logic: L) {
    type D = L["spec"]
    return {
      make<R = never>(options: { readonly draw: (h: Draw<D>, model: Scene.Model<D>) => V.Input<Scene.Intent<D>, R> }): PixiView<NameOf<L>, R> {
        // Round 3's make reads R off the drawing's type, which recurses forever on the whole Input union. R is known here.
        const draw = (h: V.Draw<D>, model: Scene.Model<D>) =>
          options.draw(Object.create(h, { children: { value: children(h.children, "pixi") } }), model) as V.Node<Scene.Intent<D>, R>
        return V.view(logic).make({ draw })
      }
    }
  }
}

export const Html = {
  /** An Effect UI component with its own Model, such as a chat box. Re-exported from effect/ui. */
  component: EffectHtml.component,
  /** An Html layer over the canvas. Game keys still reach the canvas, except keys typed into its controls. */
  layer: htmlLayer(false),
  /** An Html layer that turns off game input while it holds anything. Empty, it is absent. */
  modal: htmlLayer(true),
  /** Bind an Html view to a scene. */
  view<L extends Scene.Any>(logic: L) {
    type D = L["spec"]
    return {
      make<A extends Ui.Content<Scene.Intent<D>, any>>(options: { readonly view: (h: HtmlH<D>, model: Scene.Model<D>) => A }): HtmlView<NameOf<L>, Ui.Requirements<A>> {
        return Screen.screen(logic).make({ view: (h, model) => options.view(Object.create(h, { children: { value: children(h.children, "screen") } }), model) })
      }
    }
  }
}
export declare namespace Html {
  export type H<M> = EffectHtml.H<M>
}

export const Browser = {
  /** Bind the root stage to a scene: one canvas of `size` logical pixels, with Pixi layers under Html layers. */
  stage<L extends Scene.WithChildren & Scene.Any>(logic: L) {
    type D = L["spec"]
    type M = Scene.Intent<D>
    return {
      make<const A extends ReadonlyArray<Layer<M, any>>>(options: {
        readonly size: V.Size
        readonly label?: string
        readonly scale?: number
        readonly layers: (h: StageH<D>, model: Scene.Model<D>) => A & Ordered<A>
      }): Stage<NameOf<L>, Requirements<A>> {
        const canvas = V.view(logic).make({
          size: options.size,
          draw: (h, model) => V.stage("stage", ...options.layers(
            Object.create(withHtmlTags(h), { children: { value: children(h.children, "pixi") } }), model
          ).map(layer => layer._tag === "PixiLayer" ? layer.node : null))
        })
        const screen = Screen.screen(logic).make({
          view: (h, model) => {
            // Html layers draw the latest state. Only the canvas interpolates.
            const own = Object.create(h, {
              children: { value: children(h.children, "screen") },
              alpha: { value: 1 }, lerp: { value: (read: (model: Scene.Model<D>) => number) => read(model) }
            })
            // Round 3 resolves the viewport's type per scene, which a generic L can't reach.
            const viewport = h.viewport as unknown as (view: V.Sized<D, unknown>, options: Screen.ViewportOptions,
              ...overlays: ReadonlyArray<Screen.Overlay<M, unknown> | null>) => Ui.Content<M, Screen.Viewports>
            return viewport(canvas, { label: options.label ?? logic.spec.name, scale: options.scale ?? 2 },
              ...options.layers(own, model).map(layer => layer._tag === "HtmlLayer" ? overlay(h, layer) : null))
          }
        })
        const stage: Stage<NameOf<L>, Requirements<A>> = { kind: "stage" }
        roots.set(stage, screen)
        return stage
      }
    }
  },
  /** Run a stage on `target`: round 3's loop, one step and one frame for both roots per animation frame. */
  play: <Name extends string, R>(stage: Stage<Name, R>, props: {}, target: Element) => Screen.play(roots.get(stage)!, props, target)
}

/** An Html layer as a round 3 overlay. Empty, it is null, so an empty modal never blocks input. */
function overlay<M>(h: EffectHtml.H<M>, layer: HtmlLayer<M, unknown>) {
  const nodes = layer.content.flatMap(c => c === null || c === undefined || c === false ? [] : [c])
  if (nodes.length === 0) return null
  const content = h.div.attr("data-arcade-layer", layer.name).children(...nodes)
  if (!layer.modal) return Screen.overlay(content)
  const shown = nodes.find(n => typeof n === "object" && named.has(n))
  return Screen.modal(shown && typeof shown === "object" ? named.get(shown)! : layer.name, content)
}
