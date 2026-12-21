// Throwaway spike: a PixiJS host and element vocabulary for effect/ui, on its public API only.
import * as P from "pixi.js"
import { Context, Effect, Layer } from "effect"
import { Component, Renderer, View } from "effect/ui"

export type Transform = {
  readonly x?: number
  readonly y?: number
  readonly alpha?: number
  readonly visible?: boolean
  readonly rotation?: number
  readonly scale?: number
}
// Type aliases, not interfaces: an interface is not assignable to View.Element's props record.
export type RectProps = Transform & {
  readonly width: number
  readonly height: number
  readonly fill: number
  readonly fillAlpha?: number
}
export type CircleProps = Transform & { readonly radius: number; readonly fill: number }
export type TextProps = Transform & {
  readonly value: string
  readonly fill?: number
  readonly fontSize?: number
  readonly fontWeight?: "normal" | "bold"
}

/** Keyboard events go to every element with a handler. There is no focus on a canvas. */
export type KeyEvent = { readonly code: string }
export type Handlers<Msg> = { readonly keydown?: View.Handler<Msg, KeyEvent> }

// Shared empties. The kernel skips a field whose record is the same object as last frame's.
const NONE: Readonly<Record<string, never>> = Object.freeze({})
const LEAF: ReadonlyArray<never> = Object.freeze([])

function element<Msg, R>(
  tag: string, key: string | undefined, props: Readonly<Record<string, unknown>>,
  handlers: Handlers<Msg>, children: ReadonlyArray<View.Node<Msg, R>>
): View.Element<Msg, R> {
  return {
    _tag: "Element", tag, elementKey: key, attrs: NONE, props, handlers, eventOptions: NONE,
    refKey: undefined, mount: undefined, children
  }
}

// Leaves send nothing, so they are Element<never> and fit under any parent.
export const rect = (key: string | undefined, props: RectProps): View.Element<never> => element("rect", key, props, NONE, LEAF)
export const circle = (key: string | undefined, props: CircleProps): View.Element<never> => element("circle", key, props, NONE, LEAF)
export const text = (key: string | undefined, props: TextProps): View.Element<never> => element("text", key, props, NONE, LEAF)

// Groups take holes and arrays, normalised by the public View.children.
const group = (tag: string) =>
  <Msg = never, R = never>(key: string | undefined, ...children: ReadonlyArray<View.Input<Msg, R>>): View.Element<Msg, R> =>
    element(tag, key, NONE, NONE, View.children(children))
export const stage = group("stage")
/** A stacking context: its children never interleave with a sibling layer's. */
export const layer = group("layer")
export const container = group("container")
/** A container whose handlers receive keys while it is attached and visible. */
export const on = <Msg, R = never>(key: string | undefined, handlers: Handlers<Msg>, ...children: ReadonlyArray<View.Input<Msg, R>>): View.Element<Msg, R> =>
  element("container", key, NONE, handlers, View.children(children))

export class Host extends Context.Service<Host, { readonly stage: P.Container }>()("spike/PixiHost") {}

/** No tags on `h`: View.Vocabulary types `tags` as ElementBuilders, so the constructors live in this module. */
export interface Elements extends View.Elements {
  readonly Tags: {}
  readonly Host: Host
}

export const vocabulary: View.Vocabulary<Elements> = { name: "pixi", tags: {}, textParents: [] }

export const component = Component.withElements(vocabulary)

type Node = P.Container & { shape?: Record<string, unknown> }

export interface Stats {
  created: number
  setProp: number
  inserted: number
  removed: number
  destroyed: number
  redrawn: number
  commits: number
}

/** A retained Pixi scene graph driven by effect/ui. Geometry is rebuilt once per commit. */
export function makeHost(onCommit?: () => void) {
  const dirty = new Set<Node>()
  const detached = new Set<Node>()
  const keyed = new Map<Node, { handler: View.Handler<unknown, any>; dispatch: Renderer.Dispatch }>()
  const stats: Stats = { created: 0, setProp: 0, inserted: 0, removed: 0, destroyed: 0, redrawn: 0, commits: 0 }

  function redraw(node: Node) {
    const s = node.shape!
    const g = node as P.Graphics
    g.clear()
    // roundRect with radius 0, as @arcadekit/pixi draws it, so both sides upload the same geometry.
    if ("width" in s) g.roundRect(0, 0, s.width as number, s.height as number, 0).fill({ color: s.fill as number, alpha: (s.fillAlpha as number) ?? 1 })
    else g.circle(0, 0, s.radius as number).fill(s.fill as number)
    stats.redrawn++
  }

  const host: Renderer.Host<Node> = {
    elements: ["pixi"],
    controlled: new Set(),
    runsMounts: false,
    createElement(tag) {
      stats.created++
      let node: Node
      switch (tag) {
        case "stage":
        case "container":
          node = new P.Container()
          break
        case "layer":
          // Pixi's render group: its own instruction set, transform applied on the GPU.
          node = new P.Container({ isRenderGroup: true })
          break
        case "rect":
        case "circle":
          node = new P.Graphics()
          node.shape = {}
          break
        case "text":
          node = new P.Text({ text: "", style: { fill: 0xffffff, fontFamily: "sans-serif", fontSize: 16 } })
          break
        default:
          throw new TypeError("Unknown pixi tag " + tag)
      }
      node.label = tag
      return node
    },
    // A blank view leaves an empty text node. It must be a placeable node that draws nothing.
    createText: () => {
      const node = new P.Container()
      node.label = "#text"
      return node
    },
    setText() {},
    setAttr() {},
    setProp(node, name, value) {
      stats.setProp++
      switch (name) {
        case "x": node.x = (value as number) ?? 0; return
        case "y": node.y = (value as number) ?? 0; return
        case "alpha": node.alpha = (value as number) ?? 1; return
        case "visible": node.visible = (value as boolean) ?? true; return
        case "rotation": node.rotation = (value as number) ?? 0; return
        case "scale": node.scale.set((value as number) ?? 1); return
      }
      if (node instanceof P.Text) {
        if (name === "value") node.text = value as string
        else if (name === "fill") node.style.fill = value as number
        else if (name === "fontSize") node.style.fontSize = value as number
        else if (name === "fontWeight") node.style.fontWeight = value as "bold"
        return
      }
      if (node.shape) {
        if (node.shape[name] === value) return
        node.shape[name] = value
        dirty.add(node)
      }
    },
    insertBefore(parent, node, ref) {
      stats.inserted++
      detached.delete(node)
      if (node.parent === parent) parent.removeChild(node)
      if (ref === undefined) parent.addChild(node)
      else parent.addChildAt(node, parent.getChildIndex(ref))
    },
    remove(node) {
      stats.removed++
      node.parent?.removeChild(node)
      detached.add(node)
    },
    parentOf: node => node.parent ?? undefined,
    nextOf(node) {
      const siblings = node.parent?.children
      if (!siblings) return undefined
      return siblings[siblings.indexOf(node) + 1] as Node | undefined
    },
    setEvents(node, handlers, dispatch) {
      const handler = handlers.keydown
      if (handler === undefined) keyed.delete(node)
      else keyed.set(node, { handler, dispatch })
    },
    commit() {
      stats.commits++
      for (const node of dirty) if (!node.destroyed) redraw(node)
      dirty.clear()
      // A removed node may be inserted again in the same flush. Destroy only what stayed out.
      for (const node of detached) {
        if (node.parent) continue
        keyed.delete(node)
        for (const child of node.children) keyed.delete(child as Node)
        node.destroy({ children: true })
        stats.destroyed++
      }
      detached.clear()
      onCommit?.()
    }
  }

  function attached(node: P.Container, root: P.Container) {
    for (let at: P.Container | null = node; at; at = at.parent) {
      if (!at.visible) return false
      if (at === root) return true
    }
    return false
  }

  /** Give a key to every handler in the tree, in no particular order. */
  function key(root: P.Container, code: string) {
    for (const [node, { handler, dispatch }] of [...keyed]) {
      if (attached(node, root)) dispatch("keydown", handler, { code })
    }
  }

  return { host, stats, key }
}

/** Mount a component on a Pixi container for the life of the Scope. `onCommit` runs once at the end of each flush. */
export function mount<Props, Model, Msg, Events, R>(
  root: Component.Members<string, Props, Model, Msg, Events, R, Elements, any>,
  props: Component.PropsInput<Props>, stage: P.Container,
  options: { readonly onEmit?: (event: Events) => void; readonly onCommit?: (() => void) | undefined } = {}
) {
  return Effect.gen(function*() {
    const pixi = makeHost(options.onCommit)
    const handle = yield* Renderer.mount(root, props, stage, { onEmit: options.onEmit, head: false }).pipe(
      Effect.provide(Layer.mergeAll(Renderer.layer(pixi.host), Layer.succeed(Host, { stage })))
    )
    return { root: handle, stats: pixi.stats, key: (code: string) => pixi.key(stage, code) }
  })
}
