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
   * Called before each frame of a panel, with its live WebGPU context. `gpu` is the same in every panel of this
   * builder, and a new one after the device is lost. What you create on it stays when the panel goes, so use `resource`
   * for what should go with its panel. What every `h.frame` draws is in `h.gpuCost`, and what this submits itself is
   * not.
   */
  readonly beforeRender?: (gpu: V.Gpu, surface: V.Surface) => void
}

type Builder = Renderer.Builder<Draw, Node, Node2D.Pose>

/**
 * Create WebGPU builders with shared settings. Select antialiasing, texture filtering and the background for each new surface.
 *
 * All panels made with one builder share a device while a game runs, with its pipelines, resources and uploaded images.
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
 * Start a WebGPU view for a scene or scene tree with the default settings. Call `make` to supply the screen size, input bindings and view.
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const scene: Builder["scene"] = defaults.scene
/**
 * Say how one class of nodes looks. Give the result to `h.nodes` in the view of the game. This renderer has no groups, so the
 * view draws at `h.pose`.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const node: Builder["node"] = defaults.node
