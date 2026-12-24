import type * as V from "vgpu"
import { Vgpu } from "@arcadekit/vgpu"
import type { Exposure } from "./photo.ts"
import { Renderer, type Quality } from "./renderer.ts"
import presentShader from "./shaders/present.wgsl"
import type { Shot } from "./shot.ts"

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
}) {
  let renderer: Renderer | undefined
  let shot: Shot | undefined
  let exposure: Exposure | undefined
  const bindings: Record<string, unknown> = {}
  const builder = Vgpu.configure({
    init: { powerPreference: "high-performance" },
    onError: options.onError ?? (error => console.error(error)),
    beforeRender(gpu, surface) {
      if (renderer?.gpu !== gpu) {
        renderer = new Renderer(gpu, options.quality())
        renderer.ready.then(() => options.onReady?.(), cause => options.onFail?.(cause))
      }
      const canvas = gpuCanvas(surface)
      if (canvas && options.size) {
        const [w, h] = options.size(canvas)
        if (surface.size[0] !== w || surface.size[1] !== h) surface.resize([w, h])
      }
      renderer.quality = options.quality()
      if (shot) renderer.render(shot, surface, exposure)
      Object.assign(bindings, renderer.output)
    }
  })
  return {
    builder,
    present: { shader: presentShader, bindings },
    /** The view calls this while it builds its nodes, which is before the adapter renders. */
    show(next: Shot, photo?: Exposure) {
      shot = next
      exposure = photo
    },
    /** Paths per pixel in the photograph so far. */
    get exposed() {
      return renderer?.exposed ?? 0
    },
    get live() {
      return renderer?.live ?? false
    },
    get timings() {
      return Object.fromEntries(renderer?.timings ?? [])
    },
    settled: () => renderer?.gpu.gpu.queue.onSubmittedWorkDone()
  }
}
const gpuCanvas = (surface: V.Surface) => (surface as { readonly canvas?: HTMLCanvasElement }).canvas
