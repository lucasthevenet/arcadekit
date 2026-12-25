import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as Renderer from "./Renderer.js"

export interface Options extends Renderer.Resolution {
  readonly background?: number
  readonly antialias?: boolean
  readonly preserveDrawingBuffer?: boolean
}

interface Context<N> extends Renderer.Device<N> {
  readonly resize: (size: Renderer.Size) => void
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
    /** What the host asked for. The context follows right before it draws. */
    let current = size
    let display: number | undefined
    /** The size the context has. */
    let made = size
    function fit() {
      made = current
      ctx.resize(current)
    }
    function onLoss(event: Event) {
      event.preventDefault()
      lost = true
      ctx.reset()
    }
    function onRestore() {
      lost = false
      fit()
    }
    yield* Effect.acquireRelease(Effect.sync(() => {
      canvas.addEventListener("webglcontextlost", onLoss)
      canvas.addEventListener("webglcontextrestored", onRestore)
    }), () => Effect.sync(() => {
      canvas.removeEventListener("webglcontextlost", onLoss)
      canvas.removeEventListener("webglcontextrestored", onRestore)
    }))
    const device: Renderer.Device<N> = {
      present(batches, focus, now) {
        if (lost) return
        if (made !== current) fit()
        if (ctx.setRatio) {
          const next = Renderer.pixelRatio(options, display)
          if (next !== ratio) { ctx.setRatio(next, current); ratio = next }
        }
        ctx.present(batches, focus, now)
      },
      // A panel that fills its element has the display's own pixels, which takes a context whose ratio can change.
      ...(ctx.setRatio && {
        resize(size: Renderer.Size, ratio: number) {
          current = size
          display = ratio
        }
      })
    }
    return device
  })
}
