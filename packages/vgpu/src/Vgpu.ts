import type * as V from "vgpu"
import { Renderer } from "arcadekit/browser"
import { open } from "./device.js"
import { draw, type Draw, type Node } from "./nodes.js"

export type { Draw, Node, Rect, Circle, Sprite, Instance, Bindings } from "./nodes.js"

export interface Settings extends Renderer.Resolution {
  readonly init?: V.InitOptions
  readonly background?: number
  readonly antialias?: boolean
  readonly scaleMode?: "nearest" | "linear"
  readonly onError?: V.GpuErrorListener
  /** Synchronous access to this mount's live WebGPU context. Reacquired on device loss. */
  readonly beforeRender?: (gpu: V.Gpu, surface: V.Surface) => void
}

type Builder = Renderer.Builder<Draw, Node, Renderer.Unavailable>

/**
 * Create WebGPU builders with shared settings. Select antialiasing, texture filtering and the background for each new surface.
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
  return Renderer.define({
    draw,
    open: (canvas, size, fade) => open(canvas, size, fade, settings)
  })
}

const defaults = configure()
/**
 * Start a WebGPU view for a single scene with the default settings. Call `make` to supply the screen size, input bindings and view.
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const scene: Builder["scene"] = defaults.scene
/**
 * Build a WebGPU screen for a game or composition. A composition supplies a separate panel for each scene on the same surface.
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const game: Builder["game"] = defaults.game
