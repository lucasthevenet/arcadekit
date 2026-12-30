import type { Seen } from "../internal/node/tree.js"
import type { Reading } from "../Node.js"

export { Unavailable } from "../internal/errors.js"

export type { View2D } from "../internal/page/camera2d.js"
/** What a camera in space is made of. Give `optics3D` to `camera` of the {@link nodes} of a renderer. */
export { type Answers3D, type Frustum, type Look3D, optics3D, type Ray, type View3D } from "../internal/page/camera3d.js"
export type { Looking, Optics } from "../internal/page/cameras.js"
export type { Drawer, Stage } from "../internal/page/drawing.js"
export type { Emitting } from "../internal/page/particles.js"
export { nodes, type Nodes, type OnScreen, type Reaches } from "../internal/page/scene.js"

export type { Seen }

export type { Surfaced } from "../internal/page/surface.js"

export type Size = readonly [number, number]

/**
 * The `size` of a surface: a fixed one in logical units, such as `[1280, 720]`, or `"fill"` to follow the element.
 *
 * With `"fill"` the canvas takes the room around it, or the size the page's CSS gives it. `Browser.screen` has that size
 * now, in CSS pixels, and the drawing buffer has the display's own pixels. A renderer that cannot do this fails with
 * `Unavailable`.
 */
export type PanelSize = Size | "fill"

export interface Device<N> {
  /**
   * Draw these shapes, from first to last, in place of what was there. The list is empty when
   * there is nothing to draw. `foreground` names the node that draws the bottom layer. A change in it is what starts a
   * crossfade.
   */
  readonly present: (nodes: readonly N[], foreground: number, time: number) => void
  /**
   * Take a new logical size, for a surface that fills its element. `ratio` is the display's pixel ratio: `pixelRatio`
   * turns it into the one to draw with. The host calls this right before `present`, and only then may the drawing
   * buffer change, because the page shows a new buffer as blank until something is drawn on it.
   *
   * A device without it only draws surfaces with a fixed size.
   */
  readonly resize?: (size: Size, ratio: number) => void
  /**
   * Milliseconds the graphics card needed for the newest draw of this surface that it has finished and that was timed.
   * Undefined until there is a number. A node reads it in `Browser.screen`.
   */
  readonly gpuCost?: () => number | undefined
}

/** What a node draws. A missing value draws nothing. */
export type Content<N> = N | null | readonly (N | null)[]

/** A value, or an Effect that is asked for it before each displayed frame, such as the health of a tank. */
export type Bound<A> = A | Reading<A>
/** Every prop of a node that draws itself, each fixed or bound. */
export type Props<P> = { readonly [K in keyof P]: Bound<P[K]> }

export interface Resolution {
  /**
   * Physical pixels per logical unit. Defaults to 1, and to the pixel ratio of the display for a surface that fills
   * its element.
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
