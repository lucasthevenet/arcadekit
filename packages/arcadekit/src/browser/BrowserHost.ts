import { BrowserHost as HtmlHost, type Html } from "effect/ui/html"
import type * as Browser from "./Browser.js"
import * as Presentation from "../ui/Presentation.js"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import { surfaces, Surfaces, type ViewportError } from "./viewport.js"
import { drive, animationFrame } from "./loop.js"
import * as Layer from "effect/Layer"
import * as Exit from "effect/Exit"
import * as Scope from "effect/Scope"
import * as Session from "../Session.js"
import * as Game from "../Game.js"
import type * as Input from "../Input.js"
import { attach as devices } from "./devices.js"
import * as Scene from "../Scene.js"
import * as Tick from "../Tick.js"
import { CanvasUnavailable } from "./Canvas.js"
import * as Renderer from "./Renderer.js"
import { composed, single, type Start } from "./drivers.js"
import type { Controlled } from "./controls.js"
import type { Settings } from "./profiles.js"
import type { Source } from "../internal/trace.js"

export { CanvasUnavailable }
export type Options = Tick.Options & Session.Options
export type RestoreOptions = Tick.Options & Session.RestoreOptions
export type RuntimeError = Session.TickFailed | Session.InputFull | Session.PolicyBusy | Session.Closed | Session.Inactive

export type Handle<D extends Scene.Spec, E> =
  Pick<Session.Session<D, E>, "scene" | "player" | "read" | "changes" | "events" | "send" | "checkpoint" | "stop"> & Source & Controlled & {
    readonly input: Settings<Scene.InputLayout<D>, Scene.Intent<D>>
    readonly resize: (size: Renderer.Size) => Effect.Effect<void>
    readonly awaitExit: Effect.Effect<void, E | RuntimeError>
  }

export type MatchHandle<S extends Scene.Any, E, P> =
  Omit<Session.Match<S, E, P>, "step" | "awaitExit"> & Controlled & {
    readonly input: <T extends S>(scene: T) => Settings<Scene.InputLayout<T["spec"]>, Scene.Intent<T["spec"]> | Scene.Intent<Extract<S, Scene.Tree>["spec"]>>
    readonly resize: (size: Renderer.Size) => Effect.Effect<void>
    readonly awaitExit: Effect.Effect<void, E | RuntimeError>
  }

type WebServices<R> = Exclude<R, Scope.Scope | Html.Host | Presentation.Frames | Surfaces>
type WebError = RuntimeError | ViewportError
export type WebHandle<L extends Scene.Any> = Controlled & Session.Managed<Session.Handle<L>, WebError>
type WebRoot<L extends Scene.Any, R> = Browser.Screen<L, R> & ([Scene.Runnable<L>] extends [never] ? never : unknown)

type Surface<D extends Scene.Spec, S extends Scene.Any, I extends S, E, R, P, H, N, F> =
  Renderer.Screen<D, E, R, H, N, F> | Renderer.Stage<S, I, E, R, P, H, N, F>
type Initial<D extends Scene.Spec, S extends Scene.Any, I extends S> =
  [S] extends [never] ? Scene.Props<D> : Scene.Props<I["spec"]>

/**
 * Mount a screen in the caller's scope and return a handle for inspecting, resizing or controlling it. The host owns the clock and advances the simulation on animation frames.
 *
 * @category Lifecycle
 * @since 1.0.0-alpha.0
 */
export function mountEffect<L extends Scene.Any, R>(
  screen: WebRoot<L, R>, props: Scene.Props<NoInfer<L>["spec"]>, target: Element, options?: Options
): Effect.Effect<WebHandle<L>, CanvasUnavailable | Session.Closed | Scene.LoadError<L>,
  Scope.Scope | Presentation.Services<L> | WebServices<R>>
export function mountEffect<
  D extends Scene.Spec, E, R, H, N, F, S extends Scene.Any = never, I extends S = never, P = never
>(
  screen: Surface<D, S, I, E, R, P, H, N, F>, props: Initial<D, S, I>, canvas: HTMLCanvasElement, options?: Options
): Effect.Effect<[S] extends [never] ? Handle<D, E> : MatchHandle<S, E, P>, CanvasUnavailable | P | F, Scope.Scope | R>
export function mountEffect<D extends Scene.Spec, E, R, H, N, F, S extends Scene.Any, I extends S, P>(
  screen: Surface<D, S, I, E, R, P, H, N, F> | Browser.Screen<Scene.Any, R>,
  props: Initial<D, S, I>, target: Element, options: Options = {}
): unknown {
  if ("logic" in screen) return startWeb(screen, props as never, target, options)
  return start(screen, { props }, target as HTMLCanvasElement, options)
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
      const fade = "tree" in screen ? screen.crossfadeMs ?? 0 : 0
      const device = yield* screen.adapter.open(canvas, size, fade)
      const driver = "tree" in screen
        ? yield* composed(screen, source as Start<Scene.Props<I["spec"]>>, canvas, options, () => size)
        : yield* single(screen, source as Start<Scene.Props<D>>, canvas, options)
      yield* driver.draw(device, { steps: 0, alpha: 0, dropped: 0, backlog: 0 }, 0, size)
      return { driver, device }
    }).pipe(Scope.provide(lifetime), Effect.onError(cause => Scope.close(lifetime, Exit.failCause(cause))))
    const { session, clock, draw } = driver
    const running = yield* drive(win, canvas.ownerDocument, lifetime, session, clock, driver.tick,
      paused => driver.controls.suspend(paused), () => ({ canvas, size }),
      (timing, time, preview) => draw(device, timing, time, size, preview))
    return {
      ...driver.handle,
      ...running,
      resize: (next: Renderer.Size) => Effect.sync(() => {
        if (lifetime.state._tag === "Closed") return
        Renderer.checkSize(next)
        device.resize(next)
        size = next
      })
    }
  })
}

function connect<L extends Scene.Any, R>(
  screen: Browser.Screen<L, R>, session: Presentation.Live<NoInfer<L>>, target: Element,
  registry: ReturnType<typeof surfaces>, mode: "drive" | "observe"
) {
  return Presentation.attach(screen.logic, session, (props, onEmit) =>
    HtmlHost.mountEffect(screen.component, props, target, { onEmit, head: false }).pipe(
      Effect.provideService(Surfaces, registry.service)
    ), mode)
}

function startWeb<L extends Scene.Any, R>(
  screen: Browser.Screen<L, R>, props: Scene.Props<L["spec"]>, target: Element, options: Options
) {
  return Effect.gen(function*() {
    const win = target.ownerDocument.defaultView
    if (!win) return yield* Effect.fail(new CanvasUnavailable())
    const lifetime = yield* Scope.fork(yield* Effect.scope)
    const clock = Tick.driver(screen.logic.spec.clock, options)
    const registry = surfaces(() => clock.reset(), options.inputCapacity)
    const { session, frames } = yield* Effect.gen(function*() {
      // Session.open resolves a tree or leaf at runtime. Both publish a frame with a state.
      const session = yield* Session.open<L>(screen.logic as L & Scene.Runnable<L>, props, options)
      const frames = yield* connect(screen, session as unknown as Presentation.Live<L>, target, registry, "drive")
      return { session, frames }
    }).pipe(Scope.provide(lifetime), Effect.onError(cause => Scope.close(lifetime, Exit.failCause(cause))))
    const { step, ...handle } = session
    const tick = Effect.gen(function*() {
      const input = yield* registry.sample(frames, Scene.isTree(screen.logic))
      const result = yield* step(input as never)
      frames.publish(result.state)
    })
    const running = yield* drive(win, target.ownerDocument, lifetime,
      { ...handle, awaitExit: Effect.raceFirst(session.awaitExit, registry.failure) },
      clock, tick, registry.suspend, registry.primary,
      (timing, time, preview) => Effect.sync(() => registry.draw(frames, timing, time, preview)))
    return { ...handle, ...running }
  })
}

/** Attach to a caller-owned clock. Observe committed frames and forward discrete commands. */
export function attach<L extends Scene.Any, R>(
  screen: Browser.Screen<L, R>, session: Presentation.Live<NoInfer<L>>, target: Element
) {
  return Effect.gen(function*() {
    const win = target.ownerDocument.defaultView
    if (!win) return yield* Effect.fail(new CanvasUnavailable())
    const registry = surfaces(() => {})
    const frames = yield* connect(screen, session, target, registry, "observe")
    const next = animationFrame(win)
    const repaint = Effect.gen(function*() {
      const time = yield* next
      if (target.ownerDocument.hidden) return
      yield* registry.sample(frames, Scene.isTree(screen.logic))
      registry.draw(frames, { alpha: 1, steps: 0, dropped: 0, backlog: 0 }, time)
    })
    const fiber = yield* Effect.forkScoped(Effect.raceFirst(Effect.forever(repaint), registry.failure))
    return { awaitExit: Fiber.join(fiber) }
  })
}

/**
 * Keep the screen mounted until interruption or failure. Use this form to handle errors from the animation loop and policies in the calling Effect.
 *
 * @category Lifecycle
 * @since 1.0.0-alpha.0
 */
export function run<L extends Scene.Any, R>(
  screen: WebRoot<L, R>, props: Scene.Props<NoInfer<L>["spec"]>, target: Element, options?: Options
): Effect.Effect<void, WebError | CanvasUnavailable | Scene.LoadError<L> | Scene.Failure<L>,
  Presentation.Services<L> | WebServices<R>>
export function run<D extends Scene.Spec, E, R, H, N, F, S extends Scene.Any = never, I extends S = never, P = never>(
  screen: Surface<D, S, I, E, R, P, H, N, F>, props: Initial<D, S, I>, canvas: HTMLCanvasElement, options?: Options
): Effect.Effect<void, CanvasUnavailable | RuntimeError | P | E | F, Exclude<R, Scope.Scope>>
export function run<D extends Scene.Spec, E, R, H, N, F, S extends Scene.Any, I extends S, P>(
  screen: Surface<D, S, I, E, R, P, H, N, F> | Browser.Screen<Scene.Any, R>,
  props: Initial<D, S, I>, target: Element, options?: Options
): unknown {
  if ("logic" in screen) return Effect.scoped(Effect.flatMap(
    startWeb(screen, props as never, target, options ?? {}), handle => handle.awaitExit
  ))
  const canvas = target as HTMLCanvasElement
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
