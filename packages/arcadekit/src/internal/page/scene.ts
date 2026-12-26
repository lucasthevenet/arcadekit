/**
 * What the nodes of a page draw on a surface: each says so itself, and is drawn where it is. Nothing here knows how many
 * dimensions there are, or what a shape is. The renderer says that with its `Stage`.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Node2D from "../../Node2D.js"
import type { Adapter, Content, PanelSize, Props } from "../../browser/Renderer.js"
import type { Deferred, OnPage } from "../../Node.js"
import type { Unavailable } from "../errors.js"
import { type By, type Drawing, type Live, Making, pageOf, type Seen } from "../node/tree.js"
import { type Drawer, drawing, reading, type Stage } from "./drawing.js"
import { painter, type SurfaceView } from "./paint.js"
import { type Emitter, type Emitting, type Flow, type Now, particles } from "./particles.js"
import type { Showing } from "./screen.js"
import { around, layerOf, outside, stand, standing, type Standing } from "./standing.js"
import type { Drawable } from "./views.js"

/** A renderer. The shapes and poses are those that it alone knows. */
type Painter = By<Drawer<unknown, unknown>>
interface Picture {
  readonly key: string
  /** What draws it. */
  readonly by: Painter
  readonly nodes: unknown[]
  look?: (nodes: readonly unknown[]) => readonly unknown[]
}

/** What draws the layer of a node. A program can have a renderer for the plane and one for space, and one canvas for both. */
function layered(node: Live, { by }: Drawing, outer: Painter): Painter {
  if (by.renderer.stage === outer.renderer.stage || by.renderer.open === outer.renderer.open) return by
  throw new TypeError(
    `The layer of ${JSON.stringify(node.kind.key)} is drawn by ${by.name}, which cannot draw on a surface of ${outer.name}. Provide one renderer for both`
  )
}
function check(node: Live, { by }: Drawing, { by: on }: Picture) {
  if (by.name === on.name || by.renderer.stage === on.renderer.stage) return
  const says = `${JSON.stringify(node.kind.key)} is drawn by ${by.name}, and the picture that it is in by ${on.name}.`
  if (layerOf(node)) throw new TypeError(`${says} It is a layer itself, so give the layer to a node below it`)
  const flat = by.renderer.stage.space === Node2D.space
  throw new TypeError(`${says} ${flat ? "Put it on a Draw2D.surface or below a node with Draw2D.layer" : "Put it on a surface of its own kind"}`)
}

/** The shapes of a node and all below it, back to front. The first camera of a picture looks at all of that picture. */
function contents(painter: Painter, root: Live, at: Seen): readonly unknown[] {
  const { tree } = root, pictures: Picture[] = []
  const open = (key: string, by: Painter) => {
    const picture: Picture = { key, by, nodes: [] }
    pictures.push(picture)
    return picture
  }
  const ask = (node: Live, draw: (at: Seen) => unknown): unknown => {
    const made = draw(at)
    return Effect.isEffect(made) ? tree.read(node, () => made as Effect.Effect<unknown>) : made
  }
  const said = (node: Live, drawing: Drawing, here: unknown, picture: Picture, into: unknown[]) => {
    const { stage } = picture.by.renderer, { space } = stage
    check(node, drawing, picture)
    switch (drawing._tag) {
      case "Shapes": {
        const made = ask(node, drawing.draw) as Content<unknown> | undefined
        const shapes = (Array.isArray(made) ? made as readonly unknown[] : [made]).filter(one => one !== null && one !== undefined)
        if (!drawing.stays) into.push(...shapes)
        else if (shapes.length > 0) {
          // It takes back what carries the node, and keeps its place among what the others draw.
          const all = standing(space, node, at.alpha)
          if (all !== undefined) into.push(stage.place(`${node.id}/stays`, space.relative(all, space.identity), shapes))
        }
        return
      }
      case "Camera": {
        if (picture.look) return
        const look = ask(node, drawing.look), key = `${node.id}/camera`
        picture.look = nodes => stage.camera(key, look, here, nodes, at.size)
        return
      }
      case "Layer": return
      default: {
        const unknown: never = drawing
        throw new TypeError(`Unknown drawing ${String(unknown)}`)
      }
    }
  }
  const visit = (node: Live, above: Standing<unknown>, outer: Picture, into: unknown[]) => {
    if (node.freed) return
    const layer = layerOf(node), by = layer ? layered(node, layer, outer.by) : outer.by, { stage } = by.renderer, { space } = stage
    // A place in space says nothing about one in the plane.
    const carries = space === outer.by.renderer.stage.space ? above : around(space, node, at.alpha)
    const own = carries && stand(space, node, carries, at.alpha, node === root)
    if (!own) return
    const { here, moved } = own, picture = layer ? open(String(node.id), by) : outer
    const inner = picture !== outer ? picture.nodes : moved ? [] : into
    for (const drawing of node.drawings) said(node, drawing, here, picture, inner)
    for (const child of node.children) visit(child, own, picture, inner)
    if (moved && inner.length > 0) into.push(stage.place(String(node.id), moved, inner))
  }
  const base = open("", painter), { space } = painter.renderer.stage
  tree.alpha = at.alpha
  try {
    visit(root, outside(space), base, base.nodes)
  } finally {
    tree.alpha = 1
  }
  return pictures.flatMap(picture => {
    const nodes = picture.look ? picture.look(picture.nodes) : picture.nodes
    return picture === base ? nodes : [picture.by.renderer.stage.layer(`layer/${picture.key}`, nodes)]
  })
}

/** Let a node draw by hand, with what `tools` takes from the renderer. Its keys are its own. */
export const painting = <I, S extends Pick<Drawer<any, any>, "stage">>(service: Context.Service<I, S>): Nodes<I, S>["paint"] =>
  tools => view => drawing(service)<ShapeOf<S>, any>((renderer, key, at) => {
    const { stage } = renderer
    const whole = (made: Content<ShapeOf<S>>) => {
      const shapes = (Array.isArray(made) ? made as readonly unknown[] : [made]).filter(one => one !== null)
      return shapes.length > 0 ? stage.place(key, stage.space.identity, shapes) : null
    }
    const made = view({ ...tools(renderer), ...at })
    return Effect.isEffect(made) ? Effect.map(made, whole) : whole(made)
  }) as never

/** What a module of nodes that draw themselves is made of. */
export interface Nodes<I, S extends Pick<Drawer<any, any>, "stage">> {
  /** Draw something for the node that is being made, asked for before each displayed frame. */
  readonly draw: <R = never>(
    make: (renderer: S, key: string, at: Seen) => Content<ShapeOf<S>> | Effect.Effect<Content<ShapeOf<S>>, never, R>
  ) => Effect.Effect<void, never, Making | OnPage | I | Deferred<R>>
  /**
   * Let a node draw by hand, before each displayed frame. `tools` says what it draws with, and its keys only have to
   * differ from each other.
   */
  readonly paint: <H extends object>(tools: (renderer: S) => H) => <R = never>(
    view: (h: H & Seen) => Content<ShapeOf<S>> | Effect.Effect<Content<ShapeOf<S>>, never, R>
  ) => Effect.Effect<void, never, Making | OnPage | I | Deferred<R>>
  /** The `make` of a node that is one shape. Its props may be bound. */
  readonly shape: <P extends object>(draw: (renderer: S, key: string, props: P) => Content<ShapeOf<S>>) =>
    (props: Props<P>) => Effect.Effect<void, never, Making | OnPage | I>
  /**
   * The `make` of a node that emits particles. `make` gives the emitter for its props, `whole` completes a place that a
   * burst is given, and `draw` shows what the emitter has, from the origin of the picture. `alpha` is how far the display
   * is from the last tick to this one.
   */
  readonly particles: <C extends Flow>() => <P, At extends object, E extends Emitter<P>>(
    make: (config: Omit<C, "rate">) => E, whole: (at: At) => P,
    draw: (renderer: S, key: string, emitter: E, look: Now<Omit<C, "rate">>) => Content<ShapeOf<S>>
  ) => (props: C) => Effect.Effect<Emitting<At>, never, Making | OnPage | I>
  /** The `make` of a camera, which looks from where the node is that adds it. The first one of a picture is used. */
  readonly camera: <P extends object>() => (props: Props<P>) => Effect.Effect<void, never, Making | OnPage | I>
  /** Make what this node and those below it draw a picture of its own, over what is drawn before. */
  readonly layer: Effect.Effect<void, never, Making | OnPage | I>
  /** A surface that shows everything a node of a page and those below it draw. */
  readonly surface: <const T extends Drawable>(type: T, options: { readonly size: PanelSize; readonly crossfadeMs?: number }) =>
    SurfaceView<never, unknown, I> & Showing<T>
}
type ShapeOf<S> = S extends { readonly stage: Stage<infer N, any> } ? N : never

export function nodes<I, S extends Drawer<any, any>>(service: Context.Service<I, S>): Nodes<I, S> {
  const declare = (drawing: (by: By) => Drawing) => Effect.gen(function*() {
    const renderer = yield* service, node = yield* Making
    pageOf(node)
    node.drawings.push(drawing({ name: service.key, renderer }))
  }) as Effect.Effect<void, never, any>
  const adapter: Adapter<object, unknown, Unavailable> = {
    draw: {},
    open: (canvas, size, fade, host) =>
      Effect.flatMap(service, renderer => renderer.open(canvas, size, fade, host)) as ReturnType<Adapter<object, unknown, Unavailable>["open"]>
  }
  const surface = painter(adapter, (live, at) =>
    contents({ name: service.key, renderer: Context.get(live.services as Context.Context<I>, service) }, live, at))
  const draw = drawing(service)
  return {
    draw,
    paint: painting(service),
    shape: make => props => {
      const read = reading(props)
      return draw((renderer, key) => {
        const now = read()
        return Effect.isEffect(now) ? Effect.map(now as Effect.Effect<never>, props => make(renderer, key, props)) : make(renderer, key, now)
      })
    },
    particles: particles(service) as Nodes<I, S>["particles"],
    camera: () => props => declare(by => ({ _tag: "Camera", by, look: reading(props) })),
    layer: declare(by => ({ _tag: "Layer", by })),
    surface: (type, options) => surface(type, options, () => null) as never
  }
}
