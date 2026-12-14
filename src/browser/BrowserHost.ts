import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import type * as Scope from "effect/Scope"
import * as Game from "../Game.js"
import type * as Scene from "../Scene.js"
import * as Tick from "../Tick.js"
import * as Canvas from "./Canvas.js"
import { keyboard } from "./keyboard.js"

export class CanvasUnavailable extends Data.TaggedError("CanvasUnavailable") {}
export type Options = Tick.Options & Game.Options
export type RuntimeError = Game.TickFailed | Game.InputFull | Game.PolicyBusy | Game.Closed

export type Handle<D extends Scene.Spec, E> =
  Pick<Game.Session<D, E>, "read" | "changes" | "events" | "send" | "checkpoint" | "stop"> & {
    readonly awaitExit: Effect.Effect<void, E | RuntimeError>
  }

function animationFrame(win: Window) {
  return Effect.callback<number>(resume => {
    const id = win.requestAnimationFrame(time => resume(Effect.succeed(time)))
    return Effect.sync(() => win.cancelAnimationFrame(id))
  })
}

/** The host is the sole tick driver. The returned handle is owned by the caller's scope. */
export function mountEffect<D extends Scene.Spec, E, R>(
  screen: Canvas.Screen<D, E, R>,
  props: Scene.Props<D>,
  canvas: HTMLCanvasElement,
  options: Options = {}
): Effect.Effect<Handle<D, E>, CanvasUnavailable, Scope.Scope | R> {
  return Effect.gen(function*() {
    const win = canvas.ownerDocument.defaultView
    const ctx = canvas.getContext("2d")
    if (!win || !ctx) return yield* Effect.fail(new CanvasUnavailable())

    const clock = Tick.driver(screen.game.scene.spec.clock, options)
    const session = yield* Game.open(screen.game, props, options)
    let current = yield* session.read(s => s).pipe(Effect.orDie)
    let previous = current

    function draw(alpha: number, dropped: number, backlog: number) {
      Canvas.render(ctx!, screen, {
        ...current, alpha, dropped, backlog,
        lerp: read => {
          const start = read(previous.model)
          return start + alpha * (read(current.model) - start)
        }
      })
    }
    canvas.width = screen.size[0]
    canvas.height = screen.size[1]
    draw(0, 0, 0)
    const keys = yield* Effect.acquireRelease(
      Effect.sync(() => keyboard(canvas, screen, options.inputCapacity ?? 256, () => {
        clock.reset()
        previous = current
      })),
      keys => Effect.sync(keys.dispose)
    )
    const next = animationFrame(win)
    const frame = Effect.gen(function*() {
      const time = yield* next
      if (canvas.ownerDocument.hidden) return
      const { steps, alpha, dropped, backlog } = clock.advance(time)
      if (steps > 0) {
        if (keys.overflow) return yield* Effect.fail(new Game.InputFull())
        const input = keys.sample()
        for (const action of keys.pending.splice(0)) yield* session.send(action)
        for (let i = 0; i < steps; i++) {
          const result = yield* session.step(input)
          previous = current
          current = result.state
        }
      }
      draw(alpha, dropped, backlog)
    })
    const loop = yield* Effect.forkScoped(
      Effect.raceFirst(Effect.forever(frame), session.awaitExit).pipe(
        Effect.ensuring(Effect.andThen(Effect.sync(keys.dispose), session.stop))
      ),
      { startImmediately: true }
    )
    return {
      read: session.read,
      changes: session.changes,
      events: session.events,
      send: session.send,
      checkpoint: session.checkpoint,
      stop: Effect.andThen(session.stop, Effect.asVoid(Fiber.await(loop))),
      awaitExit: Fiber.join(loop)
    }
  })
}

/** Run until failure or interruption, surfacing errors from the animation loop and policies. */
export function run<D extends Scene.Spec, E, R>(
  screen: Canvas.Screen<D, E, R>, props: Scene.Props<D>, canvas: HTMLCanvasElement, options?: Options
) {
  return Effect.scoped(Effect.flatMap(mountEffect(screen, props, canvas, options), handle => handle.awaitExit))
}

/** Keep a screen mounted for the lifetime of a Layer. Report later runtime failures to the logger. */
export function mount<D extends Scene.Spec, E, R>(
  screen: Canvas.Screen<D, E, R>, props: Scene.Props<D>, canvas: HTMLCanvasElement, options?: Options
) {
  return Layer.effectDiscard(Effect.gen(function*() {
    const handle = yield* mountEffect(screen, props, canvas, options)
    yield* Effect.forkScoped(Effect.catchCause(handle.awaitExit, cause => Effect.logError(cause)))
  }))
}
