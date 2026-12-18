import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Scope from "effect/Scope"
import type * as Tick from "../Tick.js"
import { Trace, type Sample, type Source } from "../internal/trace.js"
import { Host, type Controlled } from "./controls.js"
import type * as Renderer from "./Renderer.js"

export function animationFrame(win: Window) {
  return Effect.callback<number>(resume => {
    const id = win.requestAnimationFrame(time => resume(Effect.succeed(time)))
    return Effect.sync(() => win.cancelAnimationFrame(id))
  })
}

type Clock = ReturnType<typeof Tick.driver>
export type Timing = ReturnType<Clock["advance"]>

/** The browser advances one clock, then paints every active presentation of that tick. */
export function drive<E, F, R>(
  win: Window, document: Document, lifetime: Scope.Closeable,
  session: Source & { readonly awaitExit: Effect.Effect<void, E>; readonly stop: Effect.Effect<void> },
  clock: Clock, tick: Effect.Effect<void, F>, suspend: (paused: boolean) => void,
  surface: () => { readonly canvas: HTMLCanvasElement; readonly size: Renderer.Size },
  draw: (timing: Timing, time: number, preview?: Sample) => Effect.Effect<void, never, R>
) {
  return Effect.gen(function*() {
    let paused = false
    let requested = 0
    let preview: Sample | undefined
    let observer: (() => void) | undefined
    const control: Controlled[typeof Host] = {
      get canvas() { return surface().canvas },
      get size() { return surface().size },
      afterDraw(callback) {
        observer = callback
        return () => { if (observer === callback) observer = undefined }
      },
      get paused() { return paused },
      get closed() { return lifetime.state._tag === "Closed" },
      hold(sample) {
        if (!paused) suspend(true)
        paused = true
        requested = 0
        preview = sample
      },
      step() {
        if (paused && !preview) requested++
      },
      resume() {
        if (!paused) return
        suspend(false)
        paused = false
        requested = 0
        preview = undefined
      }
    }
    const next = animationFrame(win)
    function* present(timing: ReturnType<typeof clock.advance>, time: number) {
      const probe = session[Trace].probe
      const start = probe?.now() ?? 0
      yield* draw(timing, time)
      if (probe) probe.draw(paused ? undefined : time, probe.now() - start, timing)
    }
    const frame = Effect.gen(function*() {
      const time = yield* next
      if (document.hidden) {
        clock.reset()
        session[Trace].probe?.idle()
        return
      }
      if (paused) {
        if (requested > 0) {
          requested--
          yield* tick
          yield* present({ steps: 1, alpha: 1, dropped: 0, backlog: 0 }, time)
        } else {
          yield* draw({ steps: 0, alpha: 1, dropped: 0, backlog: 0 }, time, preview)
        }
      } else {
        const timing = clock.advance(time)
        for (let i = 0; i < timing.steps && !paused; i++) yield* tick
        yield* present(timing, time)
      }
      observer?.()
    })
    const loop = yield* Effect.forkScoped(
      Effect.raceFirst(Effect.forever(frame), session.awaitExit).pipe(
        Effect.onExit(exit => Scope.close(lifetime, exit))
      ),
      { startImmediately: true }
    )
    return {
      [Host]: control,
      stop: Effect.andThen(session.stop, Effect.asVoid(Fiber.await(loop))),
      awaitExit: Fiber.join(loop)
    }
  })
}
