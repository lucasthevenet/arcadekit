import type * as V from "vgpu"
import { Vgpu } from "@arcadekit/vgpu"
import type { Renderer as Panel } from "arcadekit/browser"
import type { Exposure } from "./photo.ts"
import { Renderer, type Quality } from "./renderer.ts"
import presentShader from "./shaders/present.wgsl"
import type { Shot } from "./shot.ts"

/** What to show, and how to expose it if it is a photograph. */
export interface Picture {
  readonly shot: Shot
  readonly photo?: Exposure
}

/** The bridge between Arcade Kit's painter and the ray tracer. */
export function createScreen(options: Panel.Resolution & {
  readonly quality: () => Quality
  readonly onError?: V.GpuErrorListener
  readonly onReady?: () => void
  readonly onFail?: (cause: unknown) => void
  /** Milliseconds from the start of a frame until the graphics card had drawn it. Photographs are not measured. */
  readonly onCost?: (ms: number) => void
}) {
  let picture: Picture | undefined
  let exposed = 0
  let measuring = false
  const builder = Vgpu.configure({
    init: { powerPreference: "high-performance" },
    ...(options.pixelRatio && { pixelRatio: options.pixelRatio }),
    ...(options.resolution && { resolution: options.resolution }),
    onError: options.onError ?? (error => console.error(error))
  })
  const tracer = Vgpu.resource(gpu => {
    const renderer = new Renderer(gpu, options.quality())
    renderer.ready.then(() => options.onReady?.(), cause => {
      // One that went while it compiled has not failed. After a device is lost, another begins again.
      if (!renderer.disposed) options.onFail?.(cause)
    })
    return renderer
  })
  /** One frame at a time, or the time spent waiting behind other frames would count as well. */
  function measure(gpu: V.Gpu, began: number) {
    if (measuring || !options.onCost) return
    measuring = true
    // The painter submits the frame after its last node, so the queue is asked a moment later.
    Promise.resolve().then(() => gpu.gpu.queue.onSubmittedWorkDone())
      .then(() => options.onCost?.(performance.now() - began), () => {})
      .finally(() => {
        measuring = false
      })
  }
  return {
    builder,
    /**
     * What a view returns to show a picture. Arcade Kit also runs a view after every tick, and draws nothing then. A
     * film that moved on there would lose its cuts and splashes, so `develop` is called once per frame that is drawn.
     */
    show: (h: Vgpu.Draw, develop: () => Picture | undefined) => [
      h.frame("trace", ({ frame, gpu, surface, use }) => {
        const renderer = use(tracer)
        renderer.quality = options.quality()
        if (!renderer.live) return
        const began = performance.now()
        picture = develop() ?? picture
        if (!picture) return
        renderer.render(frame, picture.shot, surface, picture.photo)
        exposed = renderer.exposed
        if (!picture.photo) measure(gpu, began)
      }),
      h.effect("present", presentShader, use => use(tracer).output)
    ],
    /** Paths per pixel in the photograph so far. */
    get exposed() {
      return exposed
    }
  }
}
