/**
 * The browser host of a scene tree: HTML views over the local tier, with the devices and the clock around them.
 *
 * Each host tick samples every seat, runs one local tick (which advances the sessions the tree selected) and sets the new snapshot on the mounted root.
 */
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Scope from "effect/Scope"
import { BrowserHost as HtmlHost, Html } from "effect/ui/html"
import type { ButtonSource } from "../input/actions.js"
import { Devices } from "../input/Devices.js"
import { BindingStore, BindingsLogic } from "../input/rebinding.js"
import type { TickFailed, Unavailable } from "../internal/errors.js"
import { sampled } from "../internal/input.js"
import { type Commits, type Options as ShellOptions, type Raised, shell, type Shell } from "../internal/kernel/local.js"
import { host } from "../internal/kernel/screen.js"
import type { AnyScreen, Drawing, RootLogic, Screen, Sent } from "../internal/kernel/screen.js"
import { type Child, declare } from "../internal/kernel/session.js"
import {
  type AnyLogic, type Closed, type InScope, local, type Logic, type Placement, recordOf, type Shape
} from "../internal/kernel/contract.js"
import { type Failure, painting, Painting, type Timing } from "../internal/kernel/paint.js"
import type { Asset } from "../assets/index.js"
import { keyDown, padPresses, type Options as SeatOptions, stations } from "../internal/kernel/station.js"
import * as Tick from "../Tick.js"
import { live } from "./devices.js"
import { type Options as SurfaceOptions, surface } from "./surface.js"

export type { Helper, Screen, Snapshot } from "../internal/kernel/screen.js"

/**
 * Complete the logic of a scene with an HTML view.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const scene = host<Html.Elements>(Html.component as never)

/** How a page plays its one game: how many stations share the machine, and the seed of its random stream. */
export interface GameOptions extends Drawing {
  readonly seats?: number
  readonly seed?: number
}

const Page = local({ name: "Page" })

/**
 * A page that is one game: it opens the simulation as a local session and shows this view of it, a renderer panel or
 * an HTML screen. Write a local scene of your own instead once the page has a menu, a pause or a second game.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Scene } from "arcadekit"
 * import { Canvas, Browser } from "arcadekit/browser"
 *
 * const Pad = Input.actions("Pad", { Go: Input.button([Input.key("Space")]) })
 * const Box = Scene.simulation({ name: "Box", input: Pad })
 * const BoxView = Canvas.scene(Box.logic({})).make({
 *   size: [320, 180], view: h => h.rect("box", { x: 0, y: 0, width: 20, height: 20, fill: h.input.Go ? "red" : "teal" })
 * })
 *
 * export const play = (element: Element) =>
 *   Effect.runFork(Effect.scoped(Browser.run(Browser.game(BoxView), element, { actions: [Pad] })))
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function game<S extends Shape & { readonly tier: "simulation" }, U, B, R, R2>(
  view: Screen<Logic<S, U, B, R> & Closed<R>, R2, Html.Elements>,
  ...options: {} extends Placement<S> ? [options?: Placement<S> & GameOptions] : [options: Placement<S> & GameOptions]
): Screen<RootLogic<Shape & { readonly tier: "local" }, readonly [], {}, R>, R2, Html.Elements> {
  const { label, ...placement } = (options[0] ?? {}) as GameOptions
  const only = declare(view.logic as AnyLogic, "local", placement)
  const logic = Page.logic({ children: () => ({ game: only as Child<Logic<S, U, B, never>> }) })
  return scene(logic).make({
    view: h => h.main(h.children.game(view as never, { ...(label !== undefined && { label }) }))
  }) as never
}

export interface Options<E = never, PR = never>
  extends Omit<ShellOptions<E, PR>, "above" | "dt" | "measured">, SeatOptions, SurfaceOptions
{
  /** Simulation steps per second, whatever the display does. Defaults to 60. */
  readonly clock?: Tick.Fixed
}

/** What this host meets itself: the scope it owns, the bindings scene above the root and the surfaces it paints on. */
export type Hosted = InScope<"Bindings"> | Painting | Scope.Scope

const sixty = Tick.fixed(60)

/**
 * A rule or a view that throws is a bug in the game, and no type tells the page about it. Pages start with
 * `Effect.runFork`, which keeps a defect to itself, so the host says why it stopped. A typed failure is the page's own.
 */
const reported = Effect.tapCause((cause: Cause.Cause<unknown>) =>
  Cause.hasDies(cause) ? Effect.logError("The game stopped", cause) : Effect.void)

function animationFrame(win: Window) {
  return Effect.callback<number>(resume => {
    const id = win.requestAnimationFrame(time => resume(Effect.succeed(time)))
    return Effect.sync(() => win.cancelAnimationFrame(id))
  })
}

/** What one display frame of a host cost, for a development tool that watches it. */
export interface Drawn {
  /** The commit this frame presented. */
  readonly tick: number
  /** Milliseconds since the previous frame, or `null` for the first frame after a pause or a hidden page. */
  readonly intervalMs: number | null
  readonly drawMs: number
  /** Host ticks run since the previous frame. */
  readonly steps: number
  readonly dropped: number
  readonly backlog: number
}

/** What a development tool hears from a running host. Nothing is measured while nobody listens. */
export interface Watcher {
  /** One host tick: the commit it produced and what it cost, the sessions it advanced included. */
  readonly ticked?: (tick: number, ms: number) => void
  readonly drawn?: (frame: Drawn) => void
}

/**
 * The clock of a mounted tree, for a development tool. Pausing stops the simulation and leaves drawing, the devices
 * and the effects scenes started alone, so a paused game still answers the page.
 */
export interface Clock {
  /** Simulation steps per second, whatever the display does. */
  readonly hz: number
  readonly paused: boolean
  /** Stop the simulation. The page draws the commits of an earlier tick when it is given some, else the newest. */
  readonly pause: (past?: Commits) => void
  readonly resume: () => void
  /** Run one host tick while paused. It happens on the next tick the host asks for. */
  readonly step: () => void
  /** Hear what each host tick and each display frame cost. One listener at a time. */
  readonly watch: (listener: Watcher | undefined) => void
}

/** A mounted tree. A test ticks it by hand; `run` ticks it on animation frames. */
export interface Handle<E = never, PR = never> {
  readonly shell: Shell<E, PR>
  /** Stop, step and resume the clock, and watch what each display frame cost. */
  readonly clock: Clock
  /** One host tick: sample the devices, run the tree, redraw. */
  readonly tick: Effect.Effect<void, TickFailed | E, Scope.Scope | PR>
  /** Hand a physical source to the seat waiting for a binding. The real devices do this themselves. */
  readonly tap: (seat: number, source: ButtonSource) => void
  /**
   * Paint every mounted renderer surface once, between host ticks. `run` does this on every animation frame.
   *
   * A view that threw while drawing is a bug in the game and comes back as `PaintFailed`. A manifest a panel could
   * not load comes back as the store's own `Asset.LoadError`, and a surface that could not open as
   * `Renderer.Unavailable`. `run` fails with either.
   */
  readonly draw: (at: Timing, time: number) => Failure | undefined
}

/**
 * Mount a local tree without owning a clock, for a test or a host that ticks it itself.
 *
 * @category Hosts
 * @since 1.0.0-alpha.3
 */
export function attach<S extends Shape, U, B, R, R2, E = never, PR = never>(
  screen: Screen<RootLogic<S, U, B, R>, R2, Html.Elements>, element: Element, options: Options<E, PR> = {}
): Effect.Effect<Handle<E, PR>, never, Exclude<R | R2, Hosted> | Scope.Scope> {
  return reported(Effect.gen(function*() {
    const store = yield* BindingStore
    const saved = yield* store.load
    // Older than the page below, so it closes after every surface on it.
    const shared = yield* Scope.fork(yield* Effect.scope)
    // The browser says nothing to a pointer that rests while the canvas under it changes its size.
    const surfaces = painting(() => keys.refresh(), shared)
    const actions = sampled(options.actions)
    const tree = shell<E, PR>(screen as AnyScreen, yield* Effect.context<never>(), {
      ...options,
      dt: (options.clock ?? sixty).dt,
      above: [{ scene: recordOf(BindingsLogic)!, props: { actions, saved } }],
      measured: surfaces.measured
    })
    const seats = stations(tree, options)
    const win = element.ownerDocument.defaultView!
    const devices = yield* Effect.map(
      Effect.serviceOption(Devices),
      found => found._tag === "Some" ? found.value : live(win)
    )
    // Gamepads come from the host's shared poll; keys and pointers from the element this tree is mounted on.
    const keys = surface({ element, win }, { drives: seats.drives, waiting: () => seats.listening() !== null }, options)
    yield* Effect.addFinalizer(() => Effect.sync(() => keys.close()))
    const stop = seats.seats.flatMap(seat => [devices.listen(seat, { gamepad: true }), keys.listen(seat)])
    // While a seat waits for a binding it is mute, and the next source it drives becomes the binding.
    const idle = { pointer: () => {}, wheel: () => {}, clear: () => {} }
    stop.push(keys.listen({
      ...idle,
      key: (code, down) => {
        const waiting = seats.listening()
        if (down && waiting) seats.tap(waiting.seat, keyDown(code))
      },
      poll: () => {}
    }))
    const presses = padPresses()
    stop.push(devices.listen({
      ...idle,
      key: () => {},
      poll: pads => {
        const fresh = presses(pads)
        const waiting = seats.listening()
        const source = waiting && fresh.get(options.pads?.[waiting.seat] ?? 0)
        if (waiting && source) seats.tap(waiting.seat, source)
      }
    }, { gamepad: true }))
    yield* Effect.addFinalizer(() => Effect.sync(() => stop.forEach(off => off())))

    const root = yield* Effect.provideService(HtmlHost.mountEffect(
      (screen as unknown as Screen<unknown, never, Html.Elements>).component,
      tree.root(),
      element,
      {
        onEmit: (event: Sent) =>
          tree.raise({ path: event.path, message: event.message as Raised["message"] }),
        head: false
      }
    ), Painting, surfaces.service)

    // A development tool stops the clock. The host keeps asking for ticks, and each one is refused until it steps.
    let paused = false
    let due = 0
    let watching: Watcher | undefined
    let shown: number | undefined
    let steps = 0
    let latest = tree.snapshots()
    let past: Commits | undefined
    /** Put one tick on the page: an earlier one a tool asked for, or the newest. */
    const present = (at?: Commits) => {
      latest = tree.snapshots(at)
      past = at
      root.setProps(tree.root(latest))
    }
    const tick = Effect.gen(function*() {
      if (paused) {
        if (due === 0) return
        due--
      }
      const started = watching?.ticked === undefined ? 0 : performance.now()
      yield* tree.tick(seats.frames(devices.gamepads()))
      watching?.ticked?.(tree.state.tick, performance.now() - started)
      steps++
      seats.refresh()
      present()
    })
    yield* Effect.orDie(tick)
    return {
      shell: tree,
      clock: {
        hz: (options.clock ?? sixty).hz,
        get paused() { return paused },
        pause(at) {
          if (!paused) shown = undefined
          paused = true
          if (at !== past) present(at)
        },
        resume() {
          if (past !== undefined) present()
          paused = false
          due = 0
          shown = undefined
        },
        step() { due++ },
        watch(listener) {
          if (listener !== undefined && watching !== undefined) throw new Error("A tool already watches this host")
          watching = listener
          shown = undefined
          // A tool counts the ticks it watched, so what ran before it came is not in its first frame.
          steps = 0
        }
      },
      tick,
      tap: (seat, source) => void seats.tap(seat, source),
      draw(at, time) {
        const started = watching?.drawn === undefined ? 0 : performance.now()
        // Display time goes on while the clock stands still, and a stopped game must not move with it.
        surfaces.draw(paused ? { ...at, alpha: 1 } : at, time, latest)
        if (watching?.drawn !== undefined) {
          watching.drawn({
            tick: tree.state.tick,
            intervalMs: shown === undefined ? null : time - shown,
            drawMs: performance.now() - started,
            steps,
            dropped: at.dropped,
            backlog: at.backlog
          })
          shown = time
        }
        steps = 0
        return surfaces.failure
      }
    }
  })) as Effect.Effect<Handle<E, PR>, never, Exclude<R | R2, Hosted> | Scope.Scope>
}

/**
 * Mount a local tree under an element and run it at a fixed rate until the scope closes. A hidden page stops the
 * clock. Effects that scenes start live as long as the tree and see the services this Effect was given.
 *
 * @category Hosts
 * @since 1.0.0-alpha.3
 */
export function run<S extends Shape, U, B, R, R2, E = never, PR = never>(
  screen: Screen<RootLogic<S, U, B, R>, R2, Html.Elements>, element: Element, options: Options<E, PR> = {}
): Effect.Effect<never, Asset.LoadError | Unavailable, Exclude<R | R2, Hosted> | Scope.Scope | PR> {
  return Effect.gen(function*() {
    const handle = yield* attach(screen, element, options)
    return yield* drive(handle, element, options)
  }) as Effect.Effect<never, Asset.LoadError | Unavailable, Exclude<R | R2, Hosted> | Scope.Scope | PR>
}

/**
 * Run a tree `attach` mounted at a fixed rate until the scope closes, which is what `run` does with the handle it
 * keeps. A page that also mounts a development tool attaches, mounts the tool on the handle, and drives it here.
 *
 * @category Hosts
 * @since 1.0.0-alpha.3
 */
export function drive<E, PR>(
  handle: Handle<E, PR>, element: Element, options: Pick<Options<E, PR>, "clock"> = {}
): Effect.Effect<never, Asset.LoadError | Unavailable, Scope.Scope | PR> {
  return reported(Effect.gen(function*() {
    const win = element.ownerDocument.defaultView!
    const clock = Tick.driver(options.clock ?? sixty)
    const next = animationFrame(win)
    // A tick that fails is a bug in the game, so it ends the run instead of failing again on every frame.
    return yield* Effect.forever(Effect.gen(function*() {
      const time = yield* next
      if (win.document.hidden) return clock.reset()
      const timing = clock.advance(time)
      for (let step = 0; step < timing.steps; step++) yield* Effect.orDie(handle.tick)
      const failed = handle.draw(timing, time)
      // A view that throws while drawing is a bug in the game, so it ends the run instead of failing every frame.
      // A missing asset or a machine without the renderer is not: it ends the run with its own error.
      if (failed) return yield* failed._tag === "PaintFailed" ? Effect.die(failed) : Effect.fail(failed)
    }))
  })) as Effect.Effect<never, Asset.LoadError | Unavailable, Scope.Scope | PR>
}
