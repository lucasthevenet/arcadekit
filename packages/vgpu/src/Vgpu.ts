import type * as V from "vgpu"
import { Node2D } from "arcadekit"
import { Renderer } from "arcadekit/browser"
import { open } from "./device.js"
import { draw, type Draw, type Node } from "./nodes.js"
import { sharing } from "./shared.js"

export type { Draw, Node, Rect, Circle, Sprite, Instance, Bindings, FrameContext } from "./nodes.js"
export { resource, type Resource, type Use } from "./resources.js"

export interface Settings extends Renderer.Resolution {
  readonly init?: V.InitOptions
  /**
   * Pixel format of the canvas. Defaults to the one the browser prefers. With `"rgba16float"`, an effect or a custom
   * draw keeps the values that 8 bits would round or clamp.
   */
  readonly format?: GPUTextureFormat
  /**
   * The color space of what is drawn. Defaults to `"srgb"`. Fills, tints, the background and the output of a shader are
   * numbers in this space. Images are converted to it, so they keep their colors.
   */
  readonly colorSpace?: PredefinedColorSpace
  /**
   * How the page blends the canvas. Defaults to an opaque background. Set `"premultiplied"` without a `background` to
   * let the page show through wherever nothing is drawn, or `"opaque"` to ignore alpha.
   */
  readonly alphaMode?: GPUCanvasAlphaMode
  readonly background?: number
  readonly antialias?: boolean
  readonly scaleMode?: "nearest" | "linear"
  readonly onError?: V.GpuErrorListener
  /**
   * Called before each frame of a canvas, with its live WebGPU context. `gpu` is the same for every canvas of this
   * builder, and a new one after the device is lost. What you create on it stays when the canvas goes, so use `resource`
   * for what should go with its canvas. What every `h.frame` draws is in `h.gpuCost`, and what this submits itself is
   * not.
   */
  readonly beforeRender?: (gpu: V.Gpu, surface: V.Surface) => void
}

type Builder = Renderer.Builder<Draw, Node, Node2D.Pose>

/**
 * Create WebGPU builders with shared settings. Select antialiasing, texture filtering and the background for each new surface.
 *
 * All views made with one builder share a device while a game runs, with its pipelines, resources and uploaded images.
 * Call this once per game.
 *
 * @example
 * ```ts
 * import { Vgpu } from "@arcadekit/vgpu"
 *
 * export const renderer = Vgpu.configure({ antialias: true })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function configure(settings: Settings = {}): Builder {
  const shared = sharing(settings)
  return Renderer.define({
    draw,
    nodes: { space: Node2D.space },
    open: (canvas, size, fade, host) => open(canvas, size, fade, settings, shared(host))
  })
}

const defaults = configure()
/**
 * Say how one class of nodes looks. A view with a `size` has a canvas of its own, which the page shows. Any other one is
 * drawn on the canvas of such a view, with `h.nodes`. This renderer has no groups, so such a view
 * draws at `h.pose`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node2D } from "arcadekit"
 * import { Vgpu } from "@arcadekit/vgpu"
 *
 * class Buoy extends Node.Service<Buoy>()("Buoy", {
 *   make: () => Node2D.place({ x: 90, y: 100 })
 * }) {}
 * class Bay extends Node.Service<Bay>()("Bay", {
 *   make: Effect.fnUntraced(function*() {
 *     yield* Buoy.add("Buoy")
 *   })
 * }) {}
 *
 * const BuoyView = Vgpu.node(Buoy, h => h.circle("float", { x: h.pose.x, y: h.pose.y, radius: 12, fill: 0xeb796f }))
 * export const BayView = Vgpu.node(Bay, { size: [320, 180] }, h => h.nodes(BuoyView))
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const node: Builder["node"] = defaults.node
