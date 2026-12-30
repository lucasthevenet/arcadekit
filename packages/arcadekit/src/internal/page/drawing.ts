/** What a renderer gives to have nodes drawn, and how a node says what it draws. */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Content, Device, Props, Size } from "../../browser/Renderer.js"
import type { Deferred, OnPage } from "../../Node.js"
import type { Unavailable } from "../errors.js"
import { type By, Making, pageOf, type Seen, type Space } from "../node/tree.js"
import type { Decided } from "./culling.js"

/** How a renderer puts shapes somewhere. */
export interface Stage<N, P> {
  /** `Node2D.space` or `Node3D.space`. */
  readonly space: Space<P>
  readonly place: (key: string, pose: P, nodes: readonly N[]) => N
  /**
   * The shapes of one picture, seen through its camera. `view` says what that shows, as a `Renderer.View2D` or a
   * `Renderer.View3D`, and `look` has the props of the camera.
   */
  readonly camera: (key: string, view: any, look: any, nodes: readonly N[]) => readonly N[]
  /** A picture over what comes before it, which shares neither camera nor depth with that. */
  readonly layer: (key: string, nodes: readonly N[]) => N
  /**
   * The same shape, which stays as it is and is not shown until it is given without this again. It keeps what was expensive
   * to make for something that is out of view. Leave this out when a shape holds nothing, and it is not drawn at all.
   */
  readonly hide?: (node: N) => N
  /**
   * Whether there is a light in these shapes that throws shadows. A node that draws by hand does not say so itself. Leave
   * this out when the renderer has no shadows.
   */
  readonly shines?: (nodes: readonly N[]) => boolean
}

/**
 * What a program provides, as a Layer, to have nodes drawn. The services of one renderer that can draw on the same canvas
 * share their `open`, and those whose shapes go into the same picture share their `stage`.
 */
export interface Drawer<N, P> {
  readonly stage: Stage<N, P>
  readonly open: (canvas: HTMLCanvasElement, size: Size, crossfadeMs: number, host: Scope.Scope) =>
    Effect.Effect<Device<N>, Unavailable, Scope.Scope>
  /**
   * Set this when its canvas always has a background. The plane is drawn over what is in space, so a renderer of the
   * plane with a background would hide a space that another renderer draws.
   */
  readonly opaque?: boolean
}

/** Read the props that are bound. When none is, there is nothing to run. */
export function reading<P extends object>(props: Props<P>): () => P | Effect.Effect<P> {
  const bound = Object.entries(props).filter(([, value]) => Effect.isEffect(value)) as [string, Effect.Effect<unknown>][]
  if (bound.length === 0) return () => props as P
  return () => {
    const now = { ...props } as Record<string, unknown>
    return Effect.as(Effect.forEach(bound, ([name, value]) => Effect.map(value, one => { now[name] = one }), { discard: true }), now as P)
  }
}

/** How far something reaches from its node, as an `Extent`, and where it throws shadows as a light, as a `Shade`. */
export interface Reach {
  readonly extent?: Decided | undefined
  readonly shade?: Decided | undefined
  /** It always draws something, unless what that takes is not there yet. */
  readonly due?: boolean
}

/**
 * Draw something for the node that is being made. `make` runs before each displayed frame. `key` is a name that nothing
 * else on the surface has. What `stays` is drawn from the origin of the picture, whatever carries the node.
 */
export const drawing = <I, S>(service: Context.Service<I, S>, stays = false) => <N, R = never>(
  make: (renderer: S, key: string, at: Seen) => Content<N> | Effect.Effect<Content<N>, never, R>, reach: Reach = {}
): Effect.Effect<void, never, Making | OnPage | I | Deferred<R>> => Effect.gen(function*() {
  const renderer = yield* service, node = yield* Making, by: By = { name: service.key, renderer }
  pageOf(node)
  const key = `${node.id}/${node.drawings.length}`
  node.drawings.push({ _tag: "Shapes", by, stays, draw: at => make(renderer, key, at), ...reach })
}) as never
