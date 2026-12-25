import * as Effect from "effect/Effect"
import * as Data from "effect/Data"

export interface Preset {
  readonly scale: number
  readonly shadows: boolean
  readonly particles: number
  readonly antialias: boolean
}
export const presets = Object.freeze({
  low: Object.freeze({ scale: .5, shadows: false, particles: 500, antialias: false }),
  medium: Object.freeze({ scale: .75, shadows: false, particles: 2000, antialias: true }),
  high: Object.freeze({ scale: 1, shadows: true, particles: 8000, antialias: true })
})
export interface Options {
  readonly scales?: readonly number[]
  readonly budgetMs?: number
  /** Number of consecutive samples per decision. */
  readonly window?: number
  readonly initial?: number
}

/**
 * Feed measured render costs. In the view of a renderer panel that is `Math.max(h.cost, h.gpuCost ?? 0)`, the slower of
 * the processor and the graphics card. Require extra headroom before moving back up. A cost of zero says that nothing
 * was drawn, as in the run of a view that belongs to a commit, so it is skipped.
 */
export function adaptive(options: Options = {}) {
  const scales = [...options.scales ?? [.5, .625, .75, .875, 1]]
  const { budgetMs = 1000 / 60, window = 30, initial = scales.length - 1 } = options
  if (!Number.isFinite(budgetMs) || budgetMs <= 0 || !Number.isSafeInteger(window) || window < 1 ||
      !Number.isInteger(initial) || initial < 0 || initial >= scales.length ||
      scales.some((s, i) => !Number.isFinite(s) || s <= (scales[i - 1] ?? 0))) throw new RangeError("Invalid adaptive resolution options")
  let index = initial, cost = 0, count = 0
  function sample(ms: number) {
    if (!Number.isFinite(ms) || ms < 0) throw new RangeError("Invalid frame cost")
    if (ms === 0) return false
    // A single stall such as tab resumption cannot dominate a normal sampling window.
    cost += Math.min(ms, budgetMs * 3)
    if (++count < window) return false
    const previous = index
    const average = cost / count
    if (average > budgetMs * 1.08 && index > 0) index--
    else if (average < budgetMs * .75 && index < scales.length - 1) index++
    count = cost = 0
    return previous !== index
  }
  return {
    sample, resolution: () => scales[index]!,
    reset() { index = initial; cost = count = 0 }
  }
}

export interface Capabilities {
  readonly canvas: boolean
  readonly webgl2: boolean
  readonly webgpu: boolean
  readonly offscreen: boolean
  readonly floatTargets: boolean
}
export type Feature = keyof Capabilities
export class Unsupported extends Data.TaggedError("UnsupportedGraphics")<{ readonly choices: readonly string[] }> {}

/** Probe temporary surfaces only. No device is requested from the WebGPU adapter. */
export const probe = Effect.promise(async (): Promise<Capabilities> => {
  let canvas = false, webgl2 = false, webgpu = false, floatTargets = false
  if (typeof document !== "undefined") {
    try { canvas = !!document.createElement("canvas").getContext("2d") } catch {}
    try {
      const gl = document.createElement("canvas").getContext("webgl2")
      if (gl) {
        webgl2 = true
        floatTargets = !!gl.getExtension("EXT_color_buffer_float")
        gl.getExtension("WEBGL_lose_context")?.loseContext()
      }
    } catch {}
    try {
      const gpu = (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
      webgpu = !!(gpu && await gpu.requestAdapter())
    } catch {}
  }
  return Object.freeze({ canvas, webgl2, webgpu, floatTargets, offscreen: typeof OffscreenCanvas !== "undefined" })
})

export function select<const A extends { readonly name: string; readonly requires: readonly Feature[] }>(
  caps: Capabilities, choices: readonly A[]
): Effect.Effect<A, Unsupported> {
  const first = choices.find(c => c.requires.every(f => caps[f]))
  return first ? Effect.succeed(first) : Effect.fail(new Unsupported({ choices: choices.map(c => c.name) }))
}
