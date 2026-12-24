import type * as V from "vgpu"
import { Vgpu } from "@arcadekit/vgpu"
import type { Exposure } from "./photo.ts"
import { Renderer, type Quality } from "./renderer.ts"
import presentShader from "./shaders/present.wgsl"
import type { Shot } from "./shot.ts"

/** What to show, and how to expose it if it is a photograph. */
export interface Picture {
  readonly shot: Shot
  readonly photo?: Exposure
}

/**
 * The bridge between Arcade Kit's painter and the ray tracer. `@arcadekit/vgpu` opens one pass on the canvas, so the
 * whole frame graph runs in `beforeRender` and the finished picture is drawn as a single effect.
 */
export function createScreen(options: {
  readonly quality: () => Quality
  readonly size?: (canvas: HTMLCanvasElement) => readonly [number, number]
  readonly onError?: V.GpuErrorListener
  readonly onReady?: () => void
  readonly onFail?: (cause: unknown) => void
  /** Milliseconds from the start of a frame until the graphics card had drawn it. Photographs are not measured. */
  readonly onCost?: (ms: number) => void
}) {
  let renderer: Renderer | undefined
  let develop: () => Picture | undefined = () => undefined
  let picture: Picture | undefined
  let measuring = false
  const bindings: Record<string, unknown> = {}
  const builder = Vgpu.configure({
    init: { powerPreference: "high-performance" },
    onError: options.onError ?? (error => console.error(error)),
    beforeRender(gpu, surface) {
      if (renderer?.gpu !== gpu) {
        renderer = new Renderer(gpu, options.quality())
        renderer.ready.then(() => options.onReady?.(), cause => {
          // A device that was lost while it compiled has not failed: the adapter opens another one, and we begin again.
          if (!gpu.disposed) options.onFail?.(cause)
        })
      }
      const canvas = gpuCanvas(surface)
      if (canvas && options.size) {
        const [w, h] = options.size(canvas)
        if (surface.size[0] !== w || surface.size[1] !== h) surface.resize([w, h])
      }
      renderer.quality = options.quality()
      const began = performance.now()
      if (renderer.live) picture = develop() ?? picture
      if (renderer.live && picture) {
        renderer.render(picture.shot, surface, picture.photo)
        if (!picture.photo) measure(gpu, began)
      }
      Object.assign(bindings, renderer.output)
    }
  })
  /** One frame at a time, or the time spent waiting behind other frames would count as well. */
  function measure(gpu: V.Gpu, began: number) {
    if (measuring || !options.onCost) return
    measuring = true
    gpu.gpu.queue.onSubmittedWorkDone().then(() => options.onCost?.(performance.now() - began), () => {})
      .finally(() => {
        measuring = false
      })
  }
  return {
    builder,
    present: { shader: presentShader, bindings },
    /**
     * The view says how to make its picture. Arcade Kit also asks a view what it holds after every tick, and draws
     * nothing then. A film that moved on in the view would lose its cuts and splashes there, so it is developed once
     * per frame that is really drawn.
     */
    show(next: () => Picture | undefined) {
      develop = next
    },
    /** Paths per pixel in the photograph so far. */
    get exposed() {
      return renderer?.exposed ?? 0
    }
  }
}
const gpuCanvas = (surface: V.Surface) => (surface as { readonly canvas?: HTMLCanvasElement }).canvas
