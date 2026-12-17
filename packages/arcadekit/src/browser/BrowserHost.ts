import { BrowserHost as HtmlHost, type Html } from "effect/ui/html"
import type * as Browser from "./Browser.js"
import * as Presentation from "../ui/Presentation.js"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as Exit from "effect/Exit"
import * as Scope from "effect/Scope"
import * as Simulation from "../Simulation.js"
import * as Session from "../Session.js"
import * as Game from "../Game.js"
import type * as Input from "../Input.js"
import { attach as devices } from "./devices.js"
import type * as Scene from "../Scene.js"
import * as Tick from "../Tick.js"
import { CanvasUnavailable } from "./Canvas.js"
import * as Renderer from "./Renderer.js"
import { composed, single, type Start } from "./drivers.js"
import { Host, type Controlled } from "./controls.js"
import type { Settings } from "./profiles.js"
import { Trace, type Sample, type Source } from "../internal/trace.js"

export { CanvasUnavailable }
export type Options = Tick.Options & Session.Options
export type RestoreOptions = Tick.Options & Session.RestoreOptions
export type RuntimeError = Simulation.TickFailed | Session.InputFull | Session.PolicyBusy | Session.Closed | Session.Inactive

export type Handle<D extends Scene.Spec, E> =
  Pick<Session.Session<D, E>, "scene" | "player" | "read" | "changes" | "events" | "send" | "checkpoint" | "stop"> & Source & Controlled & {
    readonly input: Settings<Scene.InputLayout<D>, Scene.Intent<D>>
    readonly resize: (size: Renderer.Size) => Effect.Effect<void>
    readonly awaitExit: Effect.Effect<void, E | RuntimeError>
  }

export type MatchHandle<S extends Scene.Any, E, P> =
  Omit<Session.Match<S, E, P>, "step" | "awaitExit"> & Controlled & {
    readonly input: <T extends S>(scene: T) => Settings<Scene.InputLayout<T["spec"]>, Scene.Intent<T["spec"]>, Scene.Transition<S>>
    readonly resize: (size: Renderer.Size) => Effect.Effect<void>
    readonly awaitExit: Effect.Effect<void, E | RuntimeError>
  }

type Surface<D extends Scene.Spec, S extends Scene.Any, I extends S, E, R, P, H, N, F> =
  Renderer.Screen<D, E, R, H, N, F> | Renderer.Stage<S, I, E, R, P, H, N, F>
type Initial<D extends Scene.Spec, S extends Scene.Any, I extends S> =
  [S] extends [never] ? Scene.Props<D> : Scene.Props<I["spec"]>

function animationFrame(win: Window) {
  return Effect.callback<number>(resume => {
    const id = win.requestAnimationFrame(time => resume(Effect.succeed(time)))
    return Effect.sync(() => win.cancelAnimationFrame(id))
  })
}

/**
 * Mount a screen in the caller's scope and return a handle for inspecting, resizing or controlling it. The host owns the clock and advances the simulation on animation frames.
 *
 * @category Lifecycle
 * @since 1.0.0-alpha.0
 */
export function mountEffect<
  D extends Scene.Spec, E, R, H, N, F, S extends Scene.Any = never, I extends S = never, P = never
>(
  screen: Surface<D, S, I, E, R, P, H, N, F>, props: Initial<D, S, I>, canvas: HTMLCanvasElement, options?: Options
): Effect.Effect<[S] extends [never] ? Handle<D, E> : MatchHandle<S, E, P>, CanvasUnavailable | P | F, Scope.Scope | R>
export function mountEffect<D extends Scene.Spec, E, R, H, N, F, S extends Scene.Any, I extends S, P>(
  screen: Surface<D, S, I, E, R, P, H, N, F>,
  props: Scene.Props<D> | Scene.Props<I["spec"]>,
  canvas: HTMLCanvasElement,
  options: Options = {}
) {
  return start(screen, { props }, canvas, options)
}

/**
 * Resume a checkpoint with a fresh surface, bindings and frame timing. Assets are acquired again for the new scope.
 *
 * @category Lifecycle
 * @since 1.0.0-alpha.0
 */
export function restore<
  D extends Scene.Spec, E, R, H, N, F, S extends Scene.Any = never, I extends S = never, P = never
>(
  screen: Surface<D, S, I, E, R, P, H, N, F>, checkpoint: string, canvas: HTMLCanvasElement, options?: RestoreOptions
): Effect.Effect<
  [S] extends [never] ? Handle<D, E> : MatchHandle<S, E, P>, Session.InvalidCheckpoint | CanvasUnavailable | P | F, Scope.Scope | R
>
export function restore<D extends Scene.Spec, E, R, H, N, F, S extends Scene.Any, I extends S, P>(
  screen: Surface<D, S, I, E, R, P, H, N, F>, checkpoint: string, canvas: HTMLCanvasElement, options: RestoreOptions = {}
) {
  return start(screen, { checkpoint }, canvas, options)
}

function start<D extends Scene.Spec, E, R, H, N, F, S extends Scene.Any, I extends S, P>(
  screen: Surface<D, S, I, E, R, P, H, N, F>,
  source: Start<Scene.Props<D> | Scene.Props<I["spec"]>>,
  canvas: HTMLCanvasElement,
  options: Options
) {
  return Effect.gen(function*() {
    const win = canvas.ownerDocument.defaultView
    if (!win) return yield* Effect.fail(new CanvasUnavailable())
    const lifetime = yield* Scope.fork(yield* Effect.scope)
    let size = screen.size
    const { driver, device } = yield* Effect.gen(function*() {
      const fade = "views" in screen ? screen.crossfadeMs ?? 0 : 0
      const device = yield* screen.adapter.open(canvas, size, fade)
      const driver = "views" in screen
        ? yield* composed(screen, source as Start<Scene.Props<I["spec"]>>, canvas, options)
        : yield* single(screen, source as Start<Scene.Props<D>>, canvas, options)
      driver.draw(device, { steps: 0, alpha: 0, dropped: 0, backlog: 0 }, 0, size)
      return { driver, device }
    }).pipe(Scope.provide(lifetime), Effect.onError(cause => Scope.close(lifetime, Exit.failCause(cause))))
    const { session, clock, draw } = driver
    let paused = false
    let requested = 0
    let preview: Sample | undefined
    let observer: (() => void) | undefined
    const control: Controlled[typeof Host] = {
      canvas,
      get size() { return size },
      afterDraw(callback) {
        observer = callback
        return () => { if (observer === callback) observer = undefined }
      },
      get paused() { return paused },
      get closed() { return lifetime.state._tag === "Closed" },
      hold(sample) {
        if (!paused) driver.controls.suspend(true)
        paused = true
        requested = 0
        preview = sample
      },
      step() {
        if (paused && !preview) requested++
      },
      resume() {
        if (!paused) return
        driver.controls.suspend(false)
        paused = false
        requested = 0
        preview = undefined
      }
    }
    const next = animationFrame(win)
    function present(timing: ReturnType<typeof clock.advance>, time: number) {
      const probe = session[Trace].probe
      if (!probe) return draw(device, timing, time, size)
      const start = probe.now()
      draw(device, timing, time, size)
      probe.draw(paused ? undefined : time, probe.now() - start, timing)
    }
    const frame = Effect.gen(function*() {
      const time = yield* next
      if (canvas.ownerDocument.hidden) {
        session[Trace].probe?.idle()
        return
      }
      if (paused) {
        if (requested > 0) {
          requested--
          yield* driver.tick
          present({ steps: 1, alpha: 1, dropped: 0, backlog: 0 }, time)
        } else {
          draw(device, { steps: 0, alpha: 1, dropped: 0, backlog: 0 }, time, size, preview)
        }
      } else {
        const timing = clock.advance(time)
        for (let i = 0; i < timing.steps && !paused; i++) yield* driver.tick
        present(timing, time)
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
      ...driver.handle,
      [Host]: control,
      resize: (next: Renderer.Size) => Effect.sync(() => {
        if (lifetime.state._tag === "Closed") return
        Renderer.checkSize(next)
        device.resize(next)
        size = next
      }),
      stop: Effect.andThen(session.stop, Effect.asVoid(Fiber.await(loop))),
      awaitExit: Fiber.join(loop)
    }
  })
}

/** Mount the presentation for an existing game. Closing this scope leaves the session running. */
export function attach<L extends Scene.Any, R>(
  screen: Browser.Screen<L, R>, session: Presentation.Live<NoInfer<L>>, target: Element
) {
  return Presentation.attach(screen.logic, session, (props, onEmit) =>
    HtmlHost.mountEffect(screen.component, props, target, { onEmit, head: false }))
}

/**
 * Keep the screen mounted until interruption or failure. Use this form to handle errors from the animation loop and policies in the calling Effect.
 *
 * @category Lifecycle
 * @since 1.0.0-alpha.0
 */
export function run<L extends Scene.Any, R>(
  screen: Browser.Screen<L, R>, props: Scene.Props<NoInfer<L>["spec"]>, target: Element
): Effect.Effect<void, Session.Closed | Simulation.TickFailed | Scene.EntryError<L>,
  Presentation.Services<L> | Exclude<R, Scope.Scope | Html.Host | Presentation.Frames>>
export function run<D extends Scene.Spec, E, R>(
  screen: Scene.Scene<D> & { readonly tree?: never; readonly view: (canvas: HTMLCanvasElement) =>
    Game.View<Session.Managed<Session.Session<NoInfer<D>>>, E, R> } & ([] extends Scene.InitialArgs<D> ? unknown : never),
  props: Scene.Props<D>, canvas: HTMLCanvasElement, options?: Options
): Effect.Effect<void, E | Simulation.TickFailed, R | Scene.Services<D>>
export function run<T extends Scene.Tree, E, R>(
  screen: T & { readonly view: (canvas: HTMLCanvasElement) => Game.View<Session.Managed<Session.Match<Scene.Members<NoInfer<T>>>, never>, E, R> },
  props: Scene.Props<T["spec"]>, canvas: HTMLCanvasElement, options?: Options
): Effect.Effect<void, E | Simulation.TickFailed | Scene.EntryError<T>, R | Scene.TreeServices<T>>
export function run<D extends Scene.Spec, E, R, H, N, F, S extends Scene.Any = never, I extends S = never, P = never>(
  screen: Surface<D, S, I, E, R, P, H, N, F>, props: Initial<D, S, I>, canvas: HTMLCanvasElement, options?: Options
): Effect.Effect<void, CanvasUnavailable | RuntimeError | P | E | F, R>
export function run<D extends Scene.Spec, E, R, H, N, F, S extends Scene.Any, I extends S, P>(
  screen: Surface<D, S, I, E, R, P, H, N, F> | (Scene.Any & { readonly view: unknown }) | Browser.Screen<Scene.Any, R>,
  props: Initial<D, S, I>, target: Element, options?: Options
): unknown {
  if ("logic" in screen) return Presentation.run(screen.logic, props as never, live => attach(screen, live, target))
  const canvas = target as HTMLCanvasElement
  if ("spec" in screen) {
    const acquire = Session.start(screen as unknown as Scene.Scene<Scene.Spec>, props as never, options)
    return Game.play((screen.view as (canvas: HTMLCanvasElement) => Game.View<unknown, E, R>)(canvas), acquire)
  }
  return Effect.scoped(Effect.flatMap(mountEffect(screen, props, canvas, options), handle => handle.awaitExit))
}

/**
 * Build a Layer that keeps the screen mounted for its lifetime. Later failures go to the logger. Use `run` to handle them in the calling Effect.
 *
 * @category Lifecycle
 * @since 1.0.0-alpha.0
 */
export function mount<D extends Scene.Spec, E, R, H, N, F, S extends Scene.Any = never, I extends S = never, P = never>(
  screen: Surface<D, S, I, E, R, P, H, N, F>, props: Initial<D, S, I>, canvas: HTMLCanvasElement, options?: Options
) {
  return Layer.effectDiscard(Effect.gen(function*() {
    const handle = yield* mountEffect(screen, props, canvas, options)
    yield* Effect.forkScoped(Effect.catchCause(handle.awaitExit, cause => Effect.logError(cause)))
  }))
}

export interface ViewFrame<L extends Input.Layout, A> extends Input.Frame<L, A> {
  readonly time: number
}

export interface ViewOptions<S, L extends Input.Layout, A, E, R> extends Input.Profile<L, A> {
  readonly layout: L
  readonly inputCapacity?: number
  readonly onOverflow?: (error: Session.InputFull) => Effect.Effect<void>
  /** Acquire a renderer once. Handle input and render the published session on each visible frame. */
  readonly mount: Effect.Effect<
    (session: S, frame: ViewFrame<L, A>) => Effect.Effect<void, Session.Closed, R>,
    E, Scope.Scope | R
  >
}

/**
 * Mount devices and a frame loop independently of the session. Leave ticking to Session.start or
 * ClientHost.join. Use mountEffect for a screen that owns and steps its manual session.
 */
export function view<S, const L extends Input.Layout, const A = never, E = never, R = never>(
  canvas: HTMLCanvasElement, options: ViewOptions<S, L, A, E, R>
): Game.View<S, E | CanvasUnavailable, R> {
  return current => Effect.gen(function*() {
    const win = canvas.ownerDocument.defaultView
    if (!win) return yield* Effect.fail(new CanvasUnavailable())
    const draw = yield* options.mount
    const controls = yield* devices(canvas, options.layout, options, options.inputCapacity ?? 256, () => {})
    const next = animationFrame(win)
    let owner: S | undefined
    const frame = Effect.gen(function*() {
      const time = yield* next
      const session = current()
      if (session !== owner) {
        // Edges received between publication and this repaint belong to the previous frame.
        controls.clear()
        owner = session
      }
      if (session === undefined || canvas.ownerDocument.hidden) return
      const sample = yield* controls.sample
      if (current() === session) yield* draw(session, { time, ...sample })
    }).pipe(
      Effect.catchTag("Closed", () => Effect.void),
      Effect.catchTag("InputFull", error => options.onOverflow?.(error) ?? Effect.logWarning(error))
    )
    yield* Effect.forkScoped(Effect.forever(frame), { startImmediately: true })
  })
}
