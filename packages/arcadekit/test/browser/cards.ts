/** Graphics cards of several strengths, all on the one that a test runs on. */
import { vi } from "@effect/vitest"

declare module "vitest" {
  interface ProvidedContext {
    /** The card that every test of a project with a `guard` runs on. Without it that is the whole one. */
    readonly card?: Level
  }
}

/** The least that WebGPU promises of any card. */
const least = {
  maxBufferSize: 2 ** 28, maxStorageBufferBindingSize: 2 ** 27, maxStorageBuffersPerShaderStage: 8,
  maxTextureDimension2D: 8192, maxTextureArrayLayers: 256, maxSampledTexturesPerShaderStage: 16, maxSamplersPerShaderStage: 16,
  maxInterStageShaderVariables: 16, maxVertexAttributes: 16, maxVertexBufferArrayStride: 2048
} as const

export const levels = {
  /** All that the card offers, and it answers as soon as it is done. */
  strong: { limits: {}, timestamps: true, nanosecondsPerPixel: 0 },
  /** As much, but it cannot say how long it took, and it takes 66 ms for 256 by 256 pixels. */
  middle: { limits: {}, timestamps: false, nanosecondsPerPixel: 1000 },
  /** No more than WebGPU promises, and 262 ms for as many pixels. */
  weak: { limits: least, timestamps: false, nanosecondsPerPixel: 4000 }
} as const
export type Level = keyof typeof levels

/** Let the card of this page offer no more than one of this level. Mocks are taken back after each test by `guard`. */
export function offer(level: Level) {
  const { limits, timestamps } = levels[level]
  for (const [name, most] of Object.entries(limits)) {
    vi.spyOn(GPUSupportedLimits.prototype, name as keyof typeof least, "get").mockReturnValue(most)
  }
  if (timestamps) return
  const { get } = Object.getOwnPropertyDescriptor(GPUAdapter.prototype, "features")!
  vi.spyOn(GPUAdapter.prototype, "features", "get").mockImplementation(function(this: GPUAdapter) {
    return new Set([...get!.call(this) as GPUSupportedFeatures].filter(name => name !== "timestamp-query"))
  })
}

/**
 * Let the card take at least as long for each draw as one of this level takes for that many pixels. It waits that long, so
 * the time is the same on every computer. Gives back what waits until the card is done.
 */
export function drag(level: Level, pixels: () => number) {
  const { submit, onSubmittedWorkDone } = GPUQueue.prototype, { nanosecondsPerPixel } = levels[level]
  /** When the card is done with all that it was given. */
  let free = 0
  let queue: GPUQueue | undefined
  vi.spyOn(GPUQueue.prototype, "submit").mockImplementation(function(this: GPUQueue, buffers) {
    Reflect.apply(submit, this, [buffers])
    queue = this
    free = Math.max(free, performance.now()) + pixels() * nanosecondsPerPixel / 1e6
  })
  vi.spyOn(GPUQueue.prototype, "onSubmittedWorkDone").mockImplementation(async function(this: GPUQueue) {
    const left = free - performance.now()
    if (left > 0) await new Promise(resolve => setTimeout(resolve, left))
    // The browser says so a little late. That comes after the wait, so it is in every answer and not only in the quick ones.
    return Reflect.apply(onSubmittedWorkDone, this, [])
  })
  return async () => { await queue?.onSubmittedWorkDone() }
}
