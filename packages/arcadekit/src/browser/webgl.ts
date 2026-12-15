import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as Renderer from "./Renderer.js"

export interface Options extends Renderer.Resolution {
  readonly background?: number
  readonly antialias?: boolean
  readonly preserveDrawingBuffer?: boolean
}

interface Context<N> extends Renderer.Device<N> {
  readonly setRatio?: (ratio: number, size: Renderer.Size) => void
  readonly reset: () => void
  readonly destroy: () => void
}

/** Renderer-specific listeners restore the GL context. Rebuild our tree from the next visible frame. */
export function open<N>(
  backend: string, canvas: HTMLCanvasElement, size: Renderer.Size, fade: number, options: Options,
  create: (ratio: number) => Promise<Context<N>>
): Effect.Effect<Renderer.Device<N>, Renderer.Unavailable, Scope.Scope> {
  let ratio: number
  const failure = (cause: unknown) => new Renderer.Unavailable({ backend, cause })
  try { ratio = Renderer.pixelRatio(options) } catch (cause) { return Effect.fail(failure(cause)) }
  if (fade > 0) return Effect.fail(failure("Crossfades require the Canvas 2D adapter"))
  return Effect.gen(function*() {
    const ctx = yield* Effect.acquireRelease(
      Effect.tryPromise({ try: () => create(ratio), catch: failure }),
      ctx => Effect.sync(ctx.destroy)
    )
    let lost = false
    let current = size
    function onLoss(event: Event) {
      event.preventDefault()
      lost = true
      ctx.reset()
    }
    function onRestore() {
      lost = false
      ctx.resize(current)
    }
    yield* Effect.acquireRelease(Effect.sync(() => {
      canvas.addEventListener("webglcontextlost", onLoss)
      canvas.addEventListener("webglcontextrestored", onRestore)
    }), () => Effect.sync(() => {
      canvas.removeEventListener("webglcontextlost", onLoss)
      canvas.removeEventListener("webglcontextrestored", onRestore)
    }))
    const device: Renderer.Device<N> = {
      resize(size) {
        current = size
        if (!lost) ctx.resize(size)
      },
      present(batches, focus, now) {
        if (lost) return
        if (options.resolution && ctx.setRatio) {
          const next = Renderer.pixelRatio(options)
          if (next !== ratio) { ctx.setRatio(next, current); ratio = next }
        }
        ctx.present(batches, focus, now)
      }
    }
    return device
  })
}
