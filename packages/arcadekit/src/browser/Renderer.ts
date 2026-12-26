import type * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Seen } from "../internal/node/tree.js"
import type { Reading } from "../Node.js"
import { type Painter, painter } from "../internal/page/paint.js"
import type { Needing, NeedsOf } from "../internal/page/views.js"
import type { Space } from "../internal/node/tree.js"

export { Unavailable } from "../internal/errors.js"

export type { Drawer, Stage } from "../internal/page/drawing.js"
export type { Emitting } from "../internal/page/particles.js"
export { nodes, type Nodes } from "../internal/page/scene.js"

export type { Seen }

export type { NodeHelper, NodeView, Surfaced, SurfaceHelper, SurfaceView } from "../internal/page/paint.js"

export type Size = readonly [number, number]

/**
 * The `size` of a view with a surface of its own: a fixed one in logical units, such as `[1280, 720]`, or `"fill"` to
 * follow the element.
 *
 * With `"fill"` the canvas takes the room around it, or the size the page's CSS gives it. `h.size` is that size now, in
 * CSS pixels, and the drawing buffer has the display's own pixels. A renderer that cannot do this fails with
 * `Unavailable`.
 */
export type PanelSize = Size | "fill"

export interface Device<N> {
  /**
   * Draw what the view of this surface returned, from first to last, in place of what was there. The list is empty when
   * there is nothing to draw. `foreground` names the node that draws the bottom layer. A change in it is what starts a
   * crossfade.
   */
  readonly present: (nodes: readonly N[], foreground: number, time: number) => void
  /**
   * Take a new logical size, for a view that fills its element. `ratio` is the display's pixel ratio: `pixelRatio`
   * turns it into the one to draw with. The host calls this right before `present`, and only then may the drawing
   * buffer change, because the page shows a new buffer as blank until something is drawn on it.
   *
   * A device without it only draws views with a fixed size.
   */
  readonly resize?: (size: Size, ratio: number) => void
  /**
   * Milliseconds the graphics card needed for the newest draw of this surface that it has finished and that was timed.
   * Undefined until there is a number. The view reads it as `h.gpuCost`.
   */
  readonly gpuCost?: () => number | undefined
}

export interface Adapter<H, N, F, P = never> {
  readonly draw: H
  /**
   * How this renderer draws the nodes of a game. `space` is `Node2D.space` or `Node3D.space`. `place` puts what the view
   * of a node returned where the node is. Without it, a view puts it there itself, with `h.pose`.
   */
  readonly nodes?: {
    readonly space: Space<P>
    readonly place?: (key: string, pose: P, nodes: readonly N[]) => N
  }
  /**
   * Open the device of one surface, for as long as the surface is on the page. `host` is the scope of the running game.
   * It closes after every surface of that game has closed, so what several surfaces share lives there.
   */
  readonly open: (canvas: HTMLCanvasElement, size: Size, crossfadeMs: number, host: Scope.Scope) =>
    Effect.Effect<Device<N>, F, Scope.Scope>
}

/** What a view returns. A missing value draws nothing. */
export type Content<N> = N | null | readonly (N | null)[]

/**
 * What `h.nodes` and `h.session` give for a view that needs something of the program, such as an asset store for its
 * assets. It is drawn like any other shape. It has a type of its own because in one list with the shapes of the view its
 * need would get lost, and then a page that forgets the store would compile.
 */
export interface Nested<out N, out R> extends Needing<R> {
  readonly "~arcadekit/Nested": N
}
/** A shape of a view, or one of a view that it draws. */
export type Child<N> = N | Nested<N, unknown>
/** A shape around others needs what they need. A renderer returns this for a group with the children `C`. */
export type Parent<N, C> = [NeedsOf<C>] extends [never] ? N : Nested<N, NeedsOf<C>>

export interface Builder<H, N, P = never> {
  /**
   * Say how one class of nodes looks. The view gets what the node offers, and it can ask for the nodes above it as a
   * handler does. It runs on every displayed frame and cannot change the game.
   *
   * A view with a `size` has a surface of its own, and the page shows it like any HTML view. Any other one is drawn on
   * such a surface, with `h.nodes`.
   */
  readonly node: Painter<H, N, P>
}

/** Supply the drawing vocabulary and a scoped surface. The host owns the only frame loop. */
export const define = <H, N, F, P = never>(adapter: Adapter<H, N, F, P>): Builder<H, N, P> => ({ node: painter(adapter) })

/** A value, or an Effect that is asked for it before each displayed frame, such as the health of a tank. */
export type Bound<A> = A | Reading<A>
/** Every prop of a node that draws itself, each fixed or bound. */
export type Props<P> = { readonly [K in keyof P]: Bound<P[K]> }

export interface Resolution {
  /**
   * Physical pixels per logical unit. Defaults to 1, and to the pixel ratio of the display for a view that fills its
   * element.
   */
  readonly pixelRatio?: number
  /** Multiplies the physical pixel ratio without changing logical coordinates. */
  readonly resolution?: () => number
}

/** The ratio to draw with. `display` is what `pixelRatio` defaults to. */
export function pixelRatio(settings: Resolution, display = 1) {
  const base = settings.pixelRatio ?? display
  const ratio = base * (settings.resolution?.() ?? 1)
  if (!(base > 0 && ratio > 0 && Number.isFinite(ratio))) throw new RangeError("Invalid pixel ratio")
  return ratio
}
