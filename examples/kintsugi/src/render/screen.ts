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

/** What a view of this screen is given: how to draw, and what a recent draw took. */
type View = Vgpu.Draw & { readonly cost: number; readonly gpuCost: number | undefined }

/** The bridge between Arcade Kit's painter and the ray tracer. */
export function createScreen(options: Panel.Resolution & {
  readonly quality: () => Quality
  readonly onError?: V.GpuErrorListener
  readonly onReady?: () => void
  readonly onFail?: (cause: unknown) => void
  /** Milliseconds that a frame took, on the processor or on the graphics card, whichever was slower. Not for photographs. */
  readonly onCost?: (ms: number) => void
}) {
  let picture: Picture | undefined
  let exposed = 0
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
  return {
    builder,
    /**
     * What a view returns to show a picture. Arcade Kit also runs a view after every tick, and draws nothing then. A
     * film that moved on there would lose its cuts and splashes, so `develop` is called once per frame that is drawn.
     */
    show: (h: View, develop: () => Picture | undefined) => [
      h.frame("trace", ({ frame, surface, use }) => {
        const renderer = use(tracer)
        renderer.quality = options.quality()
        if (!renderer.live) return
        picture = develop() ?? picture
        if (!picture) return
        renderer.render(frame, picture.shot, surface, picture.photo)
        exposed = renderer.exposed
        if (!picture.photo) options.onCost?.(Math.max(h.cost, h.gpuCost ?? 0))
      }),
      h.effect("present", presentShader, use => use(tracer).output)
    ],
    /** Paths per pixel in the photograph so far. */
    get exposed() {
      return exposed
    }
  }
}
