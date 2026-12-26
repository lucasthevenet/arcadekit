/**
 * What the nodes of a page draw on a surface: each says so itself, and is drawn where it is. Nothing here knows how many
 * dimensions there are, or what a shape is. The renderer says that with its `Stage`.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Adapter, Content, Device, PanelSize, Props, Size } from "../../browser/Renderer.js"
import type { Deferred, OnPage } from "../../Node.js"
import type { Unavailable } from "../errors.js"
import { type Drawing, type Live, Making, pageOf, type Seen, type Space } from "../node/tree.js"
import { type Followed, followedBy, followedOf } from "./follow.js"
import { painter, type SurfaceView } from "./paint.js"
import type { Showing } from "./screen.js"
import type { Drawable } from "./views.js"

/** How a renderer puts shapes somewhere. */
export interface Stage<N, P> {
  /** `Node2D.space` or `Node3D.space`. */
  readonly space: Space<P>
  readonly place: (key: string, pose: P, nodes: readonly N[]) => N
  /** The shapes of one picture, looked at by a camera that is at `pose`. `look` has the other props of that camera. */
  readonly camera: (key: string, look: any, pose: P, nodes: readonly N[], size: Size) => readonly N[]
  /** A picture over what comes before it, which shares neither camera nor depth with that. */
  readonly layer: (key: string, nodes: readonly N[]) => N
}

/** What a program provides, as a Layer, to have nodes drawn. */
export interface Drawer<N, P> {
  readonly stage: Stage<N, P>
  readonly open: (canvas: HTMLCanvasElement, size: Size, crossfadeMs: number, host: Scope.Scope) =>
    Effect.Effect<Device<N>, Unavailable, Scope.Scope>
}

const isLayer = ({ _tag }: Drawing) => _tag === "Layer"

interface Picture<N> {
  readonly key: string
  readonly nodes: N[]
  look?: (nodes: readonly N[]) => readonly N[]
}

/** The shapes of a node and all below it, back to front. The first camera of a picture looks at all of that picture. */
function contents<N, P>(stage: Stage<N, P>, root: Live, at: Seen): readonly N[] {
  const { tree } = root, { space } = stage, pictures: Picture<N>[] = []
  const open = (key: string) => {
    const picture: Picture<N> = { key, nodes: [] }
    pictures.push(picture)
    return picture
  }
  const ask = (node: Live, draw: (at: Seen) => unknown): unknown => {
    const made = draw(at)
    return Effect.isEffect(made) ? tree.read(node, () => made as Effect.Effect<unknown>) : made
  }
  const said = (node: Live, drawing: Drawing, here: P, picture: Picture<N>, into: N[]) => {
    switch (drawing._tag) {
      case "Shapes": {
        const made = ask(node, drawing.draw) as Content<N> | undefined
        for (const one of Array.isArray(made) ? made : [made]) if (one !== null && one !== undefined) into.push(one as N)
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
  /** `above` is what the shapes around are drawn in, and `stands` where the game node followed last is in its game. */
  const visit = (node: Live, above: P, stands: P, holder: Followed | undefined, around: Picture<N>, into: N[]) => {
    if (node.freed) return
    const own = followedOf(node) ?? (node === root ? followedBy(node) : undefined), followed = own ?? holder
    let moved: P | undefined
    if (own) {
      const pose = own.pose(space, at.alpha)
      moved = holder && holder.match === own.match ? space.relative(stands, pose) : pose
      stands = pose
    }
    if (node.place?.space === space) {
      const placed = node.place.own() as P | undefined
      if (placed === undefined) return
      moved = moved ? space.compose(moved, placed) : placed
    }
    let picture = around, here = moved ? space.compose(above, moved) : above, inner: N[] = moved ? [] : into
    if (node.drawings.length > 0 && node.drawings.some(isLayer)) {
      // Nothing carries a picture of its own, so its node is at the origin of it.
      picture = open(String(node.id))
      moved = undefined
      here = space.identity
      inner = picture.nodes
    }
    for (const drawing of node.drawings) said(node, drawing, here, picture, inner)
    for (const child of node.children) visit(child, here, stands, followed, picture, inner)
    if (moved && inner.length > 0) into.push(stage.place(String(node.id), moved, inner))
  }
  const base = open("")
  tree.alpha = at.alpha
  try {
    visit(root, space.identity, space.identity, undefined, base, base.nodes)
  } finally {
    tree.alpha = 1
  }
  return pictures.flatMap(picture => {
    const nodes = picture.look ? picture.look(picture.nodes) : picture.nodes
    return picture === base ? nodes : [stage.layer(`layer/${picture.key}`, nodes)]
  })
}

/** Read the props that are bound. When none is, there is nothing to run. */
function reading<P extends object>(props: Props<P>): () => P | Effect.Effect<P> {
  const bound = Object.entries(props).filter(([, value]) => Effect.isEffect(value)) as [string, Effect.Effect<unknown>][]
  if (bound.length === 0) return () => props as P
  return () => {
    const now = { ...props } as Record<string, unknown>
    return Effect.as(Effect.forEach(bound, ([name, value]) => Effect.map(value, one => { now[name] = one }), { discard: true }), now as P)
  }
}

/**
 * Draw something for the node that is being made. `make` runs before each displayed frame. `key` is a name that nothing
 * else on the surface has.
 */
export const drawing = <I, S>(service: Context.Service<I, S>) => <N, R = never>(
  make: (renderer: S, key: string, at: Seen) => Content<N> | Effect.Effect<Content<N>, never, R>
): Effect.Effect<void, never, Making | OnPage | I | Deferred<R>> => Effect.gen(function*() {
  const renderer = yield* service, node = yield* Making
  pageOf(node)
  const key = `${node.id}/${node.drawings.length}`
  node.drawings.push({ _tag: "Shapes", draw: at => make(renderer, key, at) })
}) as never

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
  const declare = (drawing: () => Drawing) => Effect.map(Making, node => {
    pageOf(node)
    node.drawings.push(drawing())
  }) as Effect.Effect<void, never, any>
  const adapter: Adapter<object, unknown, Unavailable> = {
    draw: {},
    open: (canvas, size, fade, host) =>
      Effect.flatMap(service, renderer => renderer.open(canvas, size, fade, host)) as ReturnType<Adapter<object, unknown, Unavailable>["open"]>
  }
  const surface = painter(adapter, (live, at) =>
    contents(Context.get(live.services as Context.Context<I>, service).stage, live, at))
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
    camera: () => props => declare(() => ({ _tag: "Camera", look: reading(props) })),
    layer: declare(() => ({ _tag: "Layer" })),
    surface: (type, options) => surface(type, options, () => null) as never
  }
}
