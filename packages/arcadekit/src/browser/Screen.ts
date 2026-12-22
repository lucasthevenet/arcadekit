/**
 * The browser host of the scene tree: HTML views over the local tier, with the devices and the clock around them.
 *
 * It lives beside `Browser` until the old presentation goes. Each host tick samples every seat, runs one local tick
 * (which advances the sessions the tree selected) and sets the new snapshot on the mounted root.
 */
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import { BrowserHost as HtmlHost, Html } from "effect/ui/html"
import type { ButtonSource } from "../input/actions.js"
import { Devices } from "../input/Devices.js"
import { BindingStore, BindingsLogic } from "../input/rebinding.js"
import type { TickFailed } from "../internal/errors.js"
import { type Options as ShellOptions, shell, type Shell } from "../internal/kernel/local.js"
import { host } from "../internal/kernel/screen.js"
import type { AnyScreen, Drawing, RootLogic, Screen, Sent } from "../internal/kernel/screen.js"
import { type Child, declare } from "../internal/kernel/session.js"
import {
  type AnyLogic, type Closed, type InScope, local, type Logic, type Placement, recordOf, type Shape
} from "../internal/kernel/contract.js"
import { type PaintFailed, painting, Painting, type Timing } from "../internal/kernel/paint.js"
import type { Asset } from "../assets/index.js"
import { declared, keyDown, padDown, type Options as SeatOptions, stations } from "../internal/kernel/station.js"
import * as Tick from "../Tick.js"
import { live } from "./devices.js"
import { animationFrame } from "./loop.js"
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
 * import { Actions, Scene } from "arcadekit"
 * import { Canvas, Screen } from "arcadekit/browser"
 *
 * const Pad = Actions.actions("pad", { go: Actions.button([Actions.key("Space")]) })
 * const Box = Scene.simulation({ name: "Box", input: { go: Pad.go } })
 * const BoxView = Canvas.scene(Box.logic({})).make({
 *   size: [320, 180], view: h => h.rect("box", { x: 0, y: 0, width: 20, height: 20, fill: h.input.go ? "red" : "teal" })
 * })
 *
 * export const play = (element: Element) =>
 *   Effect.runFork(Effect.scoped(Screen.run(Screen.game(BoxView), element, { actions: [Pad] })))
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function game<S extends Shape & { readonly tier: "simulation" }, U, B, R, R2>(
  view: Screen<Logic<S, U, B, R> & Closed<R>, R2, Html.Elements>,
  ...options: {} extends Placement<S> ? [options?: Placement<S> & GameOptions] : [options: Placement<S> & GameOptions]
): Screen<RootLogic<Shape & { readonly tier: "local" }, readonly [], {}, never>, R2, Html.Elements> {
  const { label, ...placement } = (options[0] ?? {}) as GameOptions
  const only = declare(view.logic as AnyLogic, "local", placement)
  const logic = Page.logic({ children: () => ({ game: only as Child<Logic<S, U, B, never>> }) })
  return scene(logic).make({
    view: h => h.main(h.children.game(view as never, { ...(label !== undefined && { label }) }))
  }) as never
}

export interface Options<E = never, PR = never>
  extends Omit<ShellOptions<E, PR>, "above" | "dt">, SeatOptions, SurfaceOptions
{
  /** Simulation steps per second, whatever the display does. Defaults to 60. */
  readonly clock?: Tick.Fixed
}

/** What this host meets itself: the scope it owns, the bindings scene above the root and the surfaces it paints on. */
export type Hosted = InScope<"Bindings"> | Painting | Scope.Scope

const sixty = Tick.fixed(60)

/** A mounted tree. A test ticks it by hand; `run` ticks it on animation frames. */
export interface Handle<E = never, PR = never> {
  readonly shell: Shell<E, PR>
  /** One host tick: sample the devices, run the tree, redraw. */
  readonly tick: Effect.Effect<void, TickFailed | E, Scope.Scope | PR>
  /** Hand a physical source to the seat waiting for a binding. The real devices do this themselves. */
  readonly tap: (seat: number, source: ButtonSource) => void
  /**
   * Paint every mounted renderer surface once, between host ticks. `run` does this on every animation frame.
   *
   * A view that threw while drawing is a bug in the game and comes back as `PaintFailed`. A manifest a panel could
   * not load comes back as the store's own `Asset.LoadError`, which `run` fails with.
   */
  readonly draw: (at: Timing, time: number) => PaintFailed | Asset.LoadError | undefined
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
  return Effect.gen(function*() {
    const store = yield* BindingStore
    const saved = yield* store.load
    const surfaces = painting()
    const actions = declared(options.actions)
    const tree = shell<E, PR>(screen as AnyScreen, {
      ...options,
      dt: (options.clock ?? sixty).dt,
      above: [{ scene: recordOf(BindingsLogic)!, props: { actions, saved } }]
    })
    const seats = stations(tree, options)
    const win = element.ownerDocument.defaultView!
    const devices = yield* Effect.map(
      Effect.serviceOption(Devices),
      found => found._tag === "Some" ? found.value : live(win)
    )
    // Gamepads come from the host's shared poll; keys and pointers from the element this tree is mounted on.
    const keys = surface({ element, win }, options)
    yield* Effect.addFinalizer(() => Effect.sync(() => keys.close()))
    let stop: (() => void)[] = []
    const listen = () => {
      stop.forEach(off => off())
      stop = seats.seats.flatMap(seat => [devices.listen(seat, { gamepad: true }), keys.listen(seat)])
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
      stop.push(devices.listen({
        ...idle,
        key: () => {},
        poll: pads => {
          const waiting = seats.listening()
          const source = waiting && padDown(pads, options.pads?.[waiting.seat] ?? 0)
          if (waiting && source) seats.tap(waiting.seat, source)
        }
      }, { gamepad: true }))
    }
    listen()
    yield* Effect.addFinalizer(() => Effect.sync(() => stop.forEach(off => off())))

    const root = yield* Effect.provideService(HtmlHost.mountEffect(
      (screen as unknown as Screen<unknown, never, Html.Elements>).component,
      tree.root(),
      element,
      {
        onEmit: (event: Sent) =>
          tree.raise({ path: event.path, message: event.message as { readonly _tag: string } }),
        head: false
      }
    ), Painting, surfaces.service)

    const tick = Effect.gen(function*() {
      yield* tree.tick(seats.frames(devices.gamepads()))
      const before = seats.seats
      seats.refresh()
      if (seats.seats !== before) listen() // A rebind changed what every sampler reads.
      root.setProps(tree.root())
    })
    yield* tick
    return {
      shell: tree,
      tick,
      tap: (seat, source) => void seats.tap(seat, source),
      draw(at, time) {
        surfaces.draw(at, time)
        return surfaces.failure
      }
    }
  }) as Effect.Effect<Handle<E, PR>, never, Exclude<R | R2, Hosted> | Scope.Scope>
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
): Effect.Effect<never, Asset.LoadError, Exclude<R | R2, Hosted> | Scope.Scope | PR> {
  return Effect.gen(function*() {
    const handle = yield* attach(screen, element, options)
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
      // An asset the store could not load is not: it ends the run with the store's own error, never swallowed.
      if (failed) return yield* failed._tag === "AssetLoadError" ? Effect.fail(failed) : Effect.die(failed)
    }))
  }) as Effect.Effect<never, Asset.LoadError, Exclude<R | R2, Hosted> | Scope.Scope | PR>
}
