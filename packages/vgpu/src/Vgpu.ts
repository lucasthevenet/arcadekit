import type * as V from "vgpu"
import { Renderer } from "arcadekit/browser"
import { open } from "./device.js"
import { draw, type Draw, type Node } from "./nodes.js"

export type { Draw, Node, Rect, Circle, Sprite, Instance, Bindings } from "./nodes.js"

export interface Settings {
  readonly init?: V.InitOptions
  readonly background?: number
  readonly pixelRatio?: number
  readonly antialias?: boolean
  readonly scaleMode?: "nearest" | "linear"
  readonly onError?: V.GpuErrorListener
  /** Synchronous access to this mount's live WebGPU context. Reacquired on device loss. */
  readonly beforeRender?: (gpu: V.Gpu, surface: V.Surface) => void
}

type Builder = Renderer.Builder<Draw, Node, Renderer.Unavailable>

export function configure(settings: Settings = {}): Builder {
  return Renderer.define({
    draw,
    open: (canvas, size, fade) => open(canvas, size, fade, settings)
  })
}

const defaults = configure()
export const scene: Builder["scene"] = defaults.scene
export const game: Builder["game"] = defaults.game
