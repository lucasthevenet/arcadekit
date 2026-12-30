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

interface Timer {
  readonly TIME_ELAPSED_EXT: number
  readonly GPU_DISJOINT_EXT: number
}

function stopwatch(canvas: HTMLCanvasElement) {
  // This is the context that the renderer has made, or null when it made one of WebGL 1.
  const gl = canvas.getContext("webgl2")
  if (!gl) return undefined
  const timer: Timer | null = gl.getExtension("EXT_disjoint_timer_query_webgl2")
  return timer ? queries(gl, timer) : fences(gl)
}

function queries(gl: WebGL2RenderingContext, timer: Timer) {
  const query = gl.createQuery()
  let running = false
  let cost: number | undefined
  return {
    cost() {
      if (running && gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
        running = false
        // The card was interrupted, such as by a change of its clock speed, so this number means nothing.
        if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) cost = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6
      }
      return cost
    },
    time(draw: () => void) {
      // WebGL runs one timer at once, so one that the game has started goes first.
      if (running || gl.getQuery(timer.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) return draw()
      running = true
      gl.beginQuery(timer.TIME_ELAPSED_EXT, query)
      try { draw() } finally { gl.endQuery(timer.TIME_ELAPSED_EXT) }
    },
    destroy: () => gl.deleteQuery(query)
  }
}

/**
 * For Safari, Firefox and phones, which have no timer. A fence after each draw says when the card is done with it. The page
 * looks every few milliseconds, and later when it is held up or the browser is slow to tell. So a draw can seem to end
 * long after it did, and the next one right after it. Draws that wait for each other therefore share the time since the
 * card began with the first of them.
 */
function fences(gl: WebGL2RenderingContext) {
  const waiting: { readonly fence: WebGLSync; readonly since: number }[] = []
  /** How many of the draws before count as much as a new one. With more, a scene that turns slow is noticed later. */
  const kept = 4
  let closed = false, free = 0
  /** The card has worked since `began` on `shared` draws, and was last seen to be done with one at `free`. */
  let began = 0, shared = 0
  let cost: number | undefined
  const passed = ({ fence }: { readonly fence: WebGLSync }) => gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.SIGNALED
  // A browser says what the card has passed only between two tasks.
  function look() {
    if (closed) return
    const open = waiting.findIndex(one => !passed(one)), done = waiting.splice(0, open < 0 ? waiting.length : open)
    if (done.length > 0) {
      const now = performance.now(), { since } = done[0]!
      // The card rested before these draws. Or even the time since they were given is less than their share would be, so
      // some of what came before was not theirs.
      if (since >= free || (now - since) / done.length < (now - began) / (shared + done.length)) {
        began = since
        shared = 0
      }
      shared += done.length
      cost = (now - began) / shared
      shared = Math.min(shared, kept)
      began = now - cost * shared
      free = now
      for (const { fence } of done) gl.deleteSync(fence)
    }
    if (waiting.length > 0) setTimeout(look)
  }
  return {
    cost: () => cost,
    time(draw: () => void) {
      const since = performance.now()
      try { draw() } finally {
        const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
        gl.flush()
        if (fence && waiting.push({ fence, since }) === 1) setTimeout(look)
      }
    },
    destroy() { closed = true }
  }
}

/** Renderer-specific listeners restore the GL context. Rebuild our tree from the next visible frame. */
export function open<N>(
  backend: string, canvas: HTMLCanvasElement, size: Renderer.Size, fade: number, options: Options,
  create: (ratio: number) => Promise<Context<N>>
): Effect.Effect<Renderer.Device<N>, Renderer.Unavailable, Scope.Scope> {
  let ratio: number
  const failure = (cause: unknown) => new Renderer.Unavailable({ backend, cause })
  try { ratio = Renderer.pixelRatio(options) } catch (cause) { return Effect.fail(failure(cause)) }
  if (fade > 0) return Effect.fail(failure("Crossfades require Canvas.layer"))
  return Effect.gen(function*() {
    const ctx = yield* Effect.acquireRelease(
      Effect.tryPromise({ try: () => create(ratio), catch: failure }),
      ctx => Effect.sync(ctx.destroy)
    )
    let lost = false
    let watch = stopwatch(canvas)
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
      // The next context knows nothing of what this one was asked.
      watch?.destroy()
      watch = undefined
      ctx.reset()
    }
    function onRestore() {
      lost = false
      watch = stopwatch(canvas)
      fit()
    }
    yield* Effect.acquireRelease(Effect.sync(() => {
      canvas.addEventListener("webglcontextlost", onLoss)
      canvas.addEventListener("webglcontextrestored", onRestore)
    }), () => Effect.sync(() => {
      canvas.removeEventListener("webglcontextlost", onLoss)
      canvas.removeEventListener("webglcontextrestored", onRestore)
      watch?.destroy()
    }))
    const device: Renderer.Device<N> = {
      present(nodes, foreground, time) {
        if (lost) return
        if (made !== current) fit()
        if (ctx.setRatio) {
          const next = Renderer.pixelRatio(options, display)
          if (next !== ratio) { ctx.setRatio(next, current); ratio = next }
        }
        const draw = () => ctx.present(nodes, foreground, time)
        if (watch) watch.time(draw)
        else draw()
      },
      gpuCost: () => watch?.cost(),
      // A surface that fills its element has the display's own pixels, which takes a context whose ratio can change.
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
