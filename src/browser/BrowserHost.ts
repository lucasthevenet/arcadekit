import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import type * as Scope from "effect/Scope"
import * as Game from "../Game.js"
import type * as Scene from "../Scene.js"
import * as Tick from "../Tick.js"
import type * as Canvas from "./Canvas.js"
import { composed, single } from "./drivers.js"

export class CanvasUnavailable extends Data.TaggedError("CanvasUnavailable") {}
export type Options = Tick.Options & Game.Options
export type RuntimeError = Game.TickFailed | Game.InputFull | Game.PolicyBusy | Game.Closed | Game.Inactive

export type Handle<D extends Scene.Spec, E> =
  Pick<Game.Session<D, E>, "scene" | "read" | "changes" | "events" | "send" | "checkpoint" | "stop"> & {
    readonly awaitExit: Effect.Effect<void, E | RuntimeError>
  }

export type MatchHandle<S extends Scene.Any, E, P> =
  Omit<Game.Match<S, E, P>, "step" | "awaitExit"> & {
    readonly awaitExit: Effect.Effect<void, E | RuntimeError>
  }

type Surface<D extends Scene.Spec, S extends Scene.Any, I extends S, E, R, P> =
  Canvas.Screen<D, E, R> | Canvas.Stage<S, I, E, R, P>
type Initial<D extends Scene.Spec, S extends Scene.Any, I extends S> =
  [S] extends [never] ? Scene.Props<D> : Scene.Props<I["spec"]>

function animationFrame(win: Window) {
  return Effect.callback<number>(resume => {
    const id = win.requestAnimationFrame(time => resume(Effect.succeed(time)))
    return Effect.sync(() => win.cancelAnimationFrame(id))
  })
}

/** The host is the sole tick driver. The returned handle is owned by the caller's scope. */
export function mountEffect<
  D extends Scene.Spec, E, R, S extends Scene.Any = never, I extends S = never, P = never
>(
  screen: Surface<D, S, I, E, R, P>, props: Initial<D, S, I>, canvas: HTMLCanvasElement, options?: Options
): Effect.Effect<[S] extends [never] ? Handle<D, E> : MatchHandle<S, E, P>, CanvasUnavailable | P, Scope.Scope | R>
export function mountEffect<D extends Scene.Spec, E, R, S extends Scene.Any, I extends S, P>(
  screen: Surface<D, S, I, E, R, P>,
  props: Scene.Props<D> | Scene.Props<I["spec"]>,
  canvas: HTMLCanvasElement,
  options: Options = {}
) {
  return Effect.gen(function*() {
    const win = canvas.ownerDocument.defaultView
    const ctx = canvas.getContext("2d")
    if (!win || !ctx) return yield* Effect.fail(new CanvasUnavailable())

    const driver = "views" in screen
      ? yield* composed(screen, props as Scene.Props<I["spec"]>, canvas, options)
      : yield* single(screen, props as Scene.Props<D>, canvas, options)
    const { session, clock, keys, draw } = driver
    canvas.width = screen.size[0]
    canvas.height = screen.size[1]
    draw(ctx, { steps: 0, alpha: 0, dropped: 0, backlog: 0 }, 0)
    const next = animationFrame(win)
    const frame = Effect.gen(function*() {
      const time = yield* next
      if (canvas.ownerDocument.hidden) return
      const timing = clock.advance(time)
      for (let i = 0; i < timing.steps; i++) yield* driver.tick
      draw(ctx, timing, time)
    })
    const loop = yield* Effect.forkScoped(
      Effect.raceFirst(Effect.forever(frame), session.awaitExit).pipe(
        Effect.ensuring(Effect.andThen(Effect.sync(keys.dispose), session.stop))
      ),
      { startImmediately: true }
    )
    return {
      ...driver.handle,
      stop: Effect.andThen(session.stop, Effect.asVoid(Fiber.await(loop))),
      awaitExit: Fiber.join(loop)
    }
  })
}

/** Run until failure or interruption, surfacing errors from the animation loop and policies. */
export function run<D extends Scene.Spec, E, R, S extends Scene.Any = never, I extends S = never, P = never>(
  screen: Surface<D, S, I, E, R, P>, props: Initial<D, S, I>, canvas: HTMLCanvasElement, options?: Options
) {
  return Effect.scoped(Effect.flatMap(mountEffect(screen, props, canvas, options), handle => handle.awaitExit))
}

/** Keep a screen mounted for the lifetime of a Layer. Report later runtime failures to the logger. */
export function mount<D extends Scene.Spec, E, R, S extends Scene.Any = never, I extends S = never, P = never>(
  screen: Surface<D, S, I, E, R, P>, props: Initial<D, S, I>, canvas: HTMLCanvasElement, options?: Options
) {
  return Layer.effectDiscard(Effect.gen(function*() {
    const handle = yield* mountEffect(screen, props, canvas, options)
    yield* Effect.forkScoped(Effect.catchCause(handle.awaitExit, cause => Effect.logError(cause)))
  }))
}
