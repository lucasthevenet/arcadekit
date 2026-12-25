import type * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Logic, Shape } from "../internal/kernel/contract.js"
import { type Brush, painter } from "../internal/kernel/paint.js"
import type { Asked, Drawable, NodeHelper, NodeView, Offered } from "../internal/node/draw.js"
import type { Space } from "../internal/node/tree.js"

export { Unavailable } from "../internal/errors.js"

export type { NodeHelper, NodeView } from "../internal/node/draw.js"

export type Size = readonly [number, number]

/**
 * The `size` a panel is given in `make`: a fixed one in logical units, such as `[1280, 720]`, or `"fill"` to follow the
 * element.
 *
 * With `"fill"` the canvas takes the room around it, or the size the page's CSS gives it. `h.size` is that size now, in
 * CSS pixels, and the drawing buffer has the display's own pixels. A renderer that cannot do this fails with
 * `Unavailable`.
 */
export type PanelSize = Size | "fill"

export interface Batch<N> {
  readonly id: number
  readonly nodes: readonly N[]
}

export interface Device<N> {
  /** `foreground` names the scene that draws the bottom layer. A change in it is what starts a crossfade. */
  readonly present: (batches: readonly Batch<N>[], foreground: number, time: number) => void
  /**
   * Take a new logical size, for a panel that fills its element. `ratio` is the display's pixel ratio: `pixelRatio`
   * turns it into the one to draw with. The host calls this right before `present`, and only then may the drawing
   * buffer change, because the page shows a new buffer as blank until something is drawn on it.
   *
   * A device without it only draws panels with a fixed size.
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

export interface Builder<H, N, P = never> {
  /**
   * Complete the logic of a scene with a view drawn by this renderer, inside the same tree as the HTML views. Call
   * `make({ size, view })` on what it returns. `size` is a `PanelSize`, and a panel without one is only drawn inside
   * another of this renderer.
   */
  scene<S extends Shape, U, B, R>(logic: Logic<S, U, B, R>): Brush<S, U, B, R, H, N, P>
  /**
   * Say how one class of nodes looks. Give the result to `h.nodes` in the view of the game. The view gets what the node
   * offers, and it can ask for the nodes above it as a handler does. It runs on every displayed frame and cannot change
   * the game.
   */
  node<const T extends Drawable, R extends Asked = never>(
    type: T, view: (h: NodeHelper<H, P>, node: Offered<T>) => Content<N> | Effect.Effect<Content<N>, never, R>
  ): NodeView<H, N>
}

/** Supply the drawing vocabulary and a scoped surface. The host owns the only frame loop. */
export function define<H, N, F, P = never>(adapter: Adapter<H, N, F, P>): Builder<H, N, P> {
  return {
    scene: painter<H, N, F, P>(adapter),
    node: (type, view) => ({ type: type.key, view: view as never })
  }
}

export interface Resolution {
  /**
   * Physical pixels per logical unit. Defaults to 1, and to the pixel ratio of the display for a panel that fills its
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
