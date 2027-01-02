/**
 * The browser host of a page: HTML views of its nodes, with the devices and the clock around them.
 *
 * Each beat samples every seat, advances the sessions the page holds, runs its nodes and shows what they are now.
 */
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Scope from "effect/Scope"
import type { Component } from "effect/ui"
import { BrowserHost as HtmlHost, Html } from "effect/ui/html"
import { type ButtonSource, pointerDown, type StickSource } from "../input/actions.js"
import { pointerButtons } from "../input/mouse.js"
import { Devices } from "../input/Devices.js"
import { given as layers } from "../input/layer.js"
import { above, BindingStore } from "../input/rebinding.js"
import type { TickFailed, Unavailable } from "../internal/errors.js"
import { type Args, type Closed, compiledOf, type Game, type InScope, type Placement, type Shape } from "../internal/kernel/game.js"
import { keyDown, padPresses, stations } from "../internal/kernel/station.js"
import { placeOf } from "../internal/node/look.js"
import type { Heard } from "../internal/node/cell.js"
import { type Channel, Current, type Kind, type Listener, type Live } from "../internal/node/tree.js"
import { lastBeats } from "../internal/page/attention.js"
import { Keys } from "../internal/page/hands.js"
import { hostOf } from "../internal/page/host.js"
import { type Options as PageOptions, page as open, type Page } from "../internal/page/page.js"
import { pagedOf, type Screen } from "../internal/page/paged.js"
import { type Failure, painting, Painting, type Timing } from "../internal/page/painting.js"
import { type HtmlView, htmlViews, type Labelled, type Props, type Raised, type Showing } from "../internal/page/screen.js"
import { layerOf } from "../internal/page/standing.js"
import { surface as drawn, type Surfaced, type SurfaceOptions } from "../internal/page/surface.js"
import type { Commits, Frame, Offered } from "../internal/page/views.js"
import { type Controls, overheard, registered } from "../internal/sources.js"
import { join, type Watchers } from "../internal/watchers.js"
import type { Asset } from "../assets/index.js"
import * as Node from "../Node.js"
import * as Node2D from "../Node2D.js"
import * as Session from "../Session.js"
import * as Tick from "../Tick.js"
import { cursors } from "./cursor.js"
import { live } from "./devices.js"
import { type Options as InputOptions, surface as inputs } from "./surface.js"

export type { HtmlHelper, HtmlView, Labelled } from "../internal/page/screen.js"
export type { Screen } from "../internal/page/paged.js"
export type { SurfaceOptions } from "../internal/page/surface.js"

/**
 * Say how one class of nodes looks, in HTML. The view gets what the node offers and can ask for the nodes above it. A
 * click presses a button, sends a `Message.player`, or runs an Effect in the node, as any handler of it does.
 *
 * An Effect that the node offers, or that a method of it gives, may need a service of the program, such as one that it
 * forks. The view then asks the program for that service as well. Any other Effect has to find its service in `make`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Browser } from "arcadekit/browser"
 *
 * class Door extends Node.Service<Door>()("Door", {
 *   make: Effect.gen(function*() {
 *     const open = yield* Node.state(false)
 *     return { open: open.get, toggle: open.update(now => !now) }
 *   })
 * }) {}
 *
 * export const DoorView = Browser.node(Door, Effect.fn(function*(h, door) {
 *   return h.button.on("click", door.toggle).children((yield* door.open) ? "Close" : "Open")
 * }))
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const node = htmlViews(Html.component as never)

/**
 * Show everything that a node of a page and the nodes below it draw, in the plane with `Draw2D` and in space with a
 * renderer such as `@arcadekit/three`. The page shows it like a view in HTML.
 *
 * The plane always lies over what is in space, so a score needs nothing to be on top of a world. A renderer that draws
 * both, such as `@arcadekit/gpu`, does so on one canvas. Otherwise the surface has a canvas for each, which opens at the
 * first drawing that needs it.
 *
 * Make a surface once, outside the view that shows it. One that is made in a view is another surface each time the view
 * runs, with a new canvas.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Browser, Canvas, Draw2D } from "arcadekit/browser"
 *
 * class Page extends Node.Service<Page>()("Page", {
 *   make: Effect.gen(function*() {
 *     yield* Draw2D.Text.add("Title", { x: 20, y: 40, value: "Harbour", font: "24px sans-serif", fill: "white" })
 *   })
 * }) {}
 *
 * export const play = (element: Element) =>
 *   Browser.run(Browser.surface(Page, { size: "fill", label: "Harbour" }), element).pipe(
 *     Effect.provide(Canvas.layer), Effect.scoped
 *   )
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const surface = drawn

const blank: Screen = Object.freeze({ size: [0, 0] as const, cost: 0, gpuCost: undefined })

/**
 * The surface that this node is drawn on: how large it is, and what its last draw took. It is all zero before the first
 * draw. Use the size to put something at the right or the bottom, and the times to feed `Quality.adaptive`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node2D } from "arcadekit"
 * import { Browser, Draw2D } from "arcadekit/browser"
 *
 * export class Corner extends Node.Service<Corner>()("Corner", {
 *   make: Effect.gen(function*() {
 *     yield* Node2D.bind(Effect.map(Browser.screen, ({ size: [width] }) => ({ x: width - 40, y: 40 })))
 *     yield* Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 8, fill: "tomato" })
 *   })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const screen: Node.Reading<Screen> = Effect.map(Current, node => {
  const host = hostOf(node)
  // Two surfaces can show one node, and then it is the one that is drawn now.
  if (host.screen) return host.screen
  for (let at: Live | undefined = node; at; at = at.parent) {
    const { screen } = pagedOf(at)
    if (screen) return screen
  }
  return blank
})

/**
 * Where the pointer is on the surface that this node is drawn on, in units of that. A camera turns it into a point of the
 * world. It is where a finger is, or went down for a tap that has just ended, and else where the mouse is.
 *
 * It is nothing while the pointer is on another surface or on none, and for a node in a `Draw2D.viewport` while it is
 * outside of that. So a tap is about one picture only.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node, Seat } from "arcadekit"
 * import { Browser, Draw2D } from "arcadekit/browser"
 * import { Vec2 } from "arcadekit/math"
 *
 * const Pad = Input.actions("Meadow", { Tap: Input.button() })
 *
 * export class Meadow extends Node.Service<Meadow>()("Meadow", {
 *   make: Effect.gen(function*() {
 *     const goal = yield* Node.state(Vec2.zero), camera = yield* Draw2D.Camera.add("Camera", { zoom: 2 })
 *     yield* Node.connect(Seat.anyone.pressed(Pad.Tap), Effect.fn(function*() {
 *       const at = yield* Browser.pointer
 *       if (at) yield* goal.set(yield* camera.screenToWorld(at))
 *     }))
 *     return { goal: goal.get }
 *   })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const pointer: Node.Reading<{ readonly x: number; readonly y: number } | undefined> = Effect.flatMap(Current, node => {
  const { pointing } = hostOf(node)
  let root: Live | undefined = node
  while (root && !pagedOf(root).screen) root = root.parent
  const at = root && pointing.on(root)
  let picture = node
  while (picture.parent && !layerOf(Node2D.space, picture)) picture = picture.parent
  const box = layerOf(Node2D.space, picture)?.box
  if (!at || !box) return Effect.succeed(at)
  return Effect.map(box, ({ x, y, width, height }) => at.x >= x && at.y >= y && at.x < x + width && at.y < y + height ? at : undefined)
})

/**
 * Whether the player can see the page: no other tab is in front of it and its window is not minimized. Whether a window
 * counts that another one covers is up to the browser.
 *
 * A hidden page runs no ticks. It gets two last ones in the moment it is hidden, and there this is false. So a node hears
 * of it, and a match in a room can still ask for a pause.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Session } from "arcadekit"
 * import { Browser } from "arcadekit/browser"
 *
 * class Board extends Node.Service<Board>()("Board", { make: Effect.succeed({}) }) {}
 * const Game = Node.simulation(Board)
 *
 * export class Table extends Node.Service<Table>()("Table", {
 *   make: Effect.gen(function*() {
 *     yield* Session.add("Match", Game, {
 *       at: Session.room("harbor"), frozen: Effect.map(Browser.visible, visible => !visible)
 *     })
 *   })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const visible: Node.Reading<boolean> = Effect.map(Current, node => hostOf(node).attention.now !== "hidden")

/**
 * Whether what the player types goes to the page. It is false as well while the page is hidden, while another window or the
 * tools of the browser have the focus, and in a frame of another page until the player clicks in it.
 *
 * Use it for what follows the player, such as sound that is quiet while they are elsewhere. To open a menu when they go, use
 * {@link away}: a page can begin without the focus, and a gamepad can play one that has none.
 *
 * It is the same during a whole tick. A test without a browser has the focus until it says otherwise with `story.show`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Audio } from "arcadekit/audio"
 * import { Browser } from "arcadekit/browser"
 *
 * export class Quiet extends Node.Service<Quiet>()("Quiet", {
 *   make: Audio.mix(Audio.master, { gain: Effect.map(Browser.focused, focused => focused ? 1 : 0) })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const focused: Node.Reading<boolean> = Effect.map(Current, node => hostOf(node).attention.now === "focused")

/**
 * The player turns away: the page loses the focus or is hidden. Connect to it to open a pause menu.
 *
 * It is told before the matches of the page run their tick, so one that is `frozen` by it does not run another. It is told
 * for a moment between two ticks as well. What it opens stays open until the player closes it. They can go again
 * while it is open, such as to another tab after another window, so open only one.
 *
 * It is not told for a page that begins hidden or without the focus, because nobody has left that one.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Session } from "arcadekit"
 * import { Browser } from "arcadekit/browser"
 *
 * class Board extends Node.Service<Board>()("Board", { make: Effect.succeed({}) }) {}
 * const Game = Node.simulation(Board)
 *
 * export class Table extends Node.Service<Table>()("Table", {
 *   make: Effect.gen(function*() {
 *     const paused = yield* Node.state(false)
 *     yield* Node.connect(Browser.away, () => paused.set(true))
 *     yield* Session.add("Match", Game, { frozen: paused.get })
 *     return { paused: paused.get, goOn: paused.set(false) }
 *   })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const away: Heard<void> = {
  // It is a plain value and no Effect, so nobody can take it for a third answer that is true or false.
  "~arcadekit/Node/Signal": { add: (listener: Listener) => hostOf(listener.node).attention.away.add(listener) } as unknown as Channel<void>
}

/** A class of nodes that follows whatever it is given. */
type Viewer = Node.Class<any, unknown, any, Node.Making>

/** How a page plays its one game, with every seat of the machine in it. */
export interface GameOptions extends Omit<Session.Here, "_tag">, Labelled {}
/** The same, with the surface for a class of nodes that follows the root of the game. */
export interface FollowedOptions extends GameOptions, Omit<SurfaceOptions, "until"> {}

/**
 * A page that is one game: it runs the game alone and shows it. Say how with a class of nodes that follows the root of the
 * game, as `Node.follow` takes it, and with the `size` of the surface. An HTML view of that root works as well. Write a
 * node for the page once it has a menu, a pause or a second game.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node } from "arcadekit"
 * import { Browser, Canvas, Draw2D } from "arcadekit/browser"
 *
 * const Pad = Input.actions("Pad", { Go: Input.button() })
 * const PadKeys = Input.bind(Pad, { Go: [Input.key("Space")] })
 * class Box extends Node.Service<Box>()("Box", {
 *   make: Effect.gen(function*() {
 *     const x = yield* Node.state(0)
 *     yield* Node.connect(Input.pressed(Pad.Go), () => x.update(n => n + 10))
 *     return { x: x.get }
 *   })
 * }) {}
 * const Game = Node.simulation(Box, { input: [Pad], players: 1 })
 * class BoxView extends Node.Service<BoxView>()("BoxView", {
 *   make: (box: Node.Observed<typeof Box>) =>
 *     Draw2D.Rect.add("Box", { x: Node.between(box.x), y: 0, width: 20, height: 20, fill: "teal" })
 * }) {}
 *
 * export const play = (element: Element) =>
 *   Browser.run(Browser.game(Game, BoxView, { size: [320, 180] }), element).pipe(
 *     Effect.provide([Canvas.layer, Input.layer(PadKeys)]), Effect.scoped, Effect.runFork
 *   )
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function game<S extends Shape, R, R2>(
  game: Game<S, R> & Closed<R>, view: HtmlView<R2>, ...options: Args<S, GameOptions>
): Root<R | R2 | Session.Samples<S["listens"]>>
export function game<S extends Shape, R, Self, Offered, Made extends Offered, R2>(
  game: Game<S, R> & Closed<R>, view: Node.Class<Self, Offered, Node.Sights<S["root"]>, R2, string, Made>,
  options: Placement<S> & FollowedOptions
): Watching<R | Node.Paged<typeof view> | Session.Samples<S["listens"]>>
export function game(
  game: Game<any, any>, view: HtmlView<any> | Viewer, options: (GameOptions | FollowedOptions) & { readonly props?: unknown } = {}
): any {
  const { label, props, seed, fill, resume } = options
  const at = Session.here({ ...(seed !== undefined && { seed }), ...(fill !== undefined && { fill }), ...(resume !== undefined && { resume }) })
  const match = Session.add("Game", game as Game<any, never>, { props, at } as never)
  if ("make" in view) {
    const { size, crossfadeMs } = options as FollowedOptions
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.fnUntraced(function*() {
        const played = yield* match
        yield* Node.follow(compiledOf(game).kind as never, view as never, { in: played })
        return { match: played }
      })
    }) {}
    return named(drawn(Page, { size, label: label ?? game.name, ...(crossfadeMs !== undefined && { crossfadeMs }) }), game.name)
  }
  class Page extends Node.Service<Page>()("Page", { make: Effect.map(match, match => ({ match })) }) {}
  return named(node(Page, (h, { match }) => h.main(h.session(match, view, label === undefined ? {} : { label }))), game.name)
}

/** A page that is one game goes by the name of the game in a development tool, and not by the class of its root. */
const named = <V extends object>(view: V, name: string): V => Object.freeze({ ...view, name })

interface Watching<out R> extends Root<R>, Surfaced<unknown, R> {}
/** The view of a node that can be a whole page. */
export interface Root<out R = never> extends HtmlView<R>, Showing<unknown> {
  /** What a development tool calls the page. Without one, it goes by the class of its root node. */
  readonly name?: string
}
/**
 * What the program provides for a page: the services its nodes and its views ask for, and the actions that they and its matches
 * listen to. An action that no `Input.layer` has is left over by name.
 */
export type Needs<V> = V extends Showing<infer T> & HtmlView<infer R>
  ? Node.Settled<R> | (unknown extends T ? never : Node.Paged<T>) : never
/** What the node of a page offers. */
export type RootOf<V> = V extends Showing<infer T> ? Offered<T> : never
/** The props of a page, optional when all of them are. */
export type PropsOf<V> = V extends Showing<infer T>
  ? T extends Node.Class<any, any, infer Props, any, any, any> ? {} extends Props ? { readonly props?: Props } : { readonly props: Props }
    : unknown extends T ? {} : { readonly props: "Only a class of nodes can be a page. A contract cannot be made" }
  : never
type Given<V, O> = {} extends PropsOf<V> ? [options?: O & PropsOf<V>] : [options: O & PropsOf<V>]

export interface Options<E = never, PR = never> extends Omit<PageOptions<E, PR>, "dt" | "seats">, InputOptions {
  /** Simulation steps per second, whatever the display does. Defaults to 60. */
  readonly clock?: Tick.Fixed
}

/** What this host meets itself: the scope it owns, the bindings above the page and the surfaces it paints on. */
export type Hosted = InScope<"Bindings"> | Painting | Scope.Scope

type Shows = typeof Props.Type

const sixty = Tick.fixed(60)

/**
 * Pages start with `Effect.runFork`, which keeps every failure to itself, so the host says why it stopped: a handler or a
 * view that throws, a missing asset, a machine without the renderer. A page that is closed has nothing to say.
 */
const reported = Effect.tapCause((cause: Cause.Cause<unknown>) =>
  Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError("The game stopped", cause))

/**
 * The next frame of the display, or nothing at once when the page is hidden and has not been `told` yet. A hidden page gets
 * no frame. The fiber goes on inside of the event, because a page that is being closed runs nothing after it.
 */
function animationFrame(win: Window, told: () => boolean) {
  return Effect.callback<number | undefined>(resume => {
    const { document } = win
    const go = (time?: number) => {
      stop()
      resume(Effect.succeed(time))
    }
    const hide = () => { if (document.hidden && !told()) go() }
    const id = win.requestAnimationFrame(go)
    const stop = () => {
      win.cancelAnimationFrame(id)
      document.removeEventListener("visibilitychange", hide)
    }
    document.addEventListener("visibilitychange", hide)
    hide()
    return Effect.sync(stop)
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
 * The clock of a mounted page, for the development tools. Pausing stops the simulation and leaves drawing, the devices
 * and what the nodes forked alone, so a paused game still answers the page. All tools stop and start the same clock, so
 * the last one that asked decides.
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
  /**
   * Hear what each host tick and each display frame cost, until the function it returns is called. Several tools can
   * listen at once and hear the same frames, so the first frame of one that joins others counts from the frame before.
   */
  readonly watch: (listener: Watcher) => () => void
}

/** A mounted page. A test ticks it by hand; `run` ticks it on animation frames. */
export interface Handle<E = never, PR = never, out Shape = unknown> {
  readonly page: Page<E, PR>
  /** Ask the node of the page something, as of the last tick. */
  readonly read: <A>(what: (page: Shape) => A | Effect.Effect<A, never, any>) => A
  /** Stop, step and resume the clock, and watch what each display frame cost. */
  readonly clock: Clock
  /** Hold actions and send messages for the seats of the page, as a tool that plays does. */
  readonly controls: Controls
  /** One beat: sample the devices, run the page, redraw. */
  readonly tick: Effect.Effect<void, TickFailed | E, Scope.Scope | PR>
  /**
   * The same beat, for a host with a clock: it was due at this time of `performance.now()`. So a press can say how
   * long before that it went down. With `tick` it says 0.
   */
  readonly tickAt: (due: number) => Effect.Effect<void, TickFailed | E, Scope.Scope | PR>
  /** Hand a physical source to the seat waiting for a binding. The real devices do this themselves. */
  readonly tap: (seat: number, source: ButtonSource | StickSource) => void
  /**
   * Paint every mounted renderer surface once, between host ticks. `run` does this on every animation frame.
   *
   * A node that threw while it was drawn is a bug in the game and comes back as `PaintFailed`. A picture of `Node.load`
   * that could not be loaded comes back as its own `Asset.LoadError`, and a surface that could not open as
   * `Renderer.Unavailable`. `run` fails with either.
   */
  readonly draw: (at: Timing, time: number) => Failure | undefined
}

/**
 * Mount a page without owning a clock, for a test or a host that ticks it itself.
 *
 * @category Hosts
 * @since 1.0.0-alpha.3
 */
export function attach<V extends Root<unknown>, E = never, PR = never>(
  view: V, element: Element, ...given: Given<V, Options<E, PR>>
): Effect.Effect<Handle<E, PR, RootOf<V>>, never, Exclude<Needs<V>, Hosted> | Scope.Scope> {
  const options = (given[0] ?? {}) as Options<E, PR> & { readonly props?: unknown }
  return overheard(reported(Effect.gen(function*() {
    const store = yield* BindingStore
    const saved = yield* store.load
    // Older than the page below, so it closes after every surface on it.
    const shared = yield* Scope.fork(yield* Effect.scope)
    // The browser says nothing to a pointer that rests while the canvas under it changes its size.
    const surfaces = painting(() => keys.refresh(), shared, raised => page.raise(raised, win.event?.timeStamp))
    const services = yield* Effect.context<never>(), input = layers(services), { actions } = input
    const doc = element.ownerDocument, win = doc.defaultView!
    if (input.odd) yield* Effect.logWarning(input.odd)
    if (!("make" in (view.kind as object))) throw new TypeError(`${view.type} is a contract, which cannot be made`)
    const page = open<E, PR>(above(view.kind as Kind, options.props ?? {}, input, saved), {}, services, {
      ...options, presence: () => doc.hidden ? "hidden" : doc.hasFocus() ? "focused" : "visible",
      seats: input.seats.length, dt: (options.clock ?? sixty).dt, hold: (player, action, value, time) => seats.seats[Number(player)]!.hold(action, value, time),
      globals: new Set(actions.filter(({ control }) => control._tag === "Button" && control.global).map(({ id }) => id))
    })
    yield* Effect.addFinalizer(() => page.close)
    // A player can be gone and back between two ticks, and a browser can stop a hidden page before its last ones.
    const noticing = new AbortController(), notice = () => page.attention.notice()
    doc.addEventListener("visibilitychange", notice, { signal: noticing.signal })
    for (const name of ["blur", "focus"]) win.addEventListener(name, notice, { signal: noticing.signal })
    yield* Effect.addFinalizer(() => Effect.sync(() => noticing.abort()))
    const { bindings } = page
    const ask = <A>(effect: Effect.Effect<A>) => page.tree.now(effect)
    const seats = stations({
      listening: () => ask(bindings.listening), changed: () => ask(bindings.changed),
      answer: (seat, source) => ask(bindings.answer(seat, source))
    }, input)
    const devices = yield* Effect.map(
      Effect.serviceOption(Devices),
      found => found._tag === "Some" ? found.value : live(win)
    )
    /** Whether a view did something since the last click, and whether the page was told about a pointer that nothing hears. */
    let answered = false, told = false
    const clicked = (used: boolean) => {
      const lost = used || answered || told || surfaces.shown ? [] : seats.pointed()
      answered = false
      if (lost.length === 0) return
      told = true
      Effect.runForkWith(services)(Effect.logWarning(
        `Nothing heard a click. A pointer presses ${lost.join(", ")} on a picture, and this page has shown none. Use \`.on("click", …)\` in a view.`
      ))
    }
    // Gamepads come from the host's shared poll; keys and pointers from the element this tree is mounted on.
    const keys = inputs({ element, win }, {
      drives: seats.drives, waiting: () => seats.listening() !== null, clear: () => page.hands.clear(), hold: (mark, at, time) => page.holding.read(mark, at, time), clicked, clicks: seats.clicks,
      pressed: button => {
        const waiting = seats.listening(), name = pointerButtons[button]
        // The game hears a mouse on a picture only, so without one its buttons would press nothing.
        return waiting !== null && name !== undefined && surfaces.shown && seats.tap(waiting.seat, pointerDown(name))
      },
      point: (canvas, sample) => {
        const used = page.hands.point(canvas, sample)
        // A finger on a control is no tap on the picture behind it. A mouse is somewhere, whatever it is over.
        if (!(used && sample.device === "touch")) page.pointing.hear(canvas, sample)
        return used
      },
      wheel: (canvas, at, by) => page.hands.wheel(canvas, at, by), keyed: () => actions.some(({ id }) => id === Keys.Accept.id),
      menu: () => page.hands.scope !== undefined
    }, options)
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
        const fresh = presses(pads), waiting = seats.listening()
        if (!waiting) return
        const own = input.seats[waiting.seat]?.pad
        for (const source of own === undefined ? [...fresh.values()].flat() : fresh.get(own) ?? []) seats.tap(waiting.seat, source)
      }
    }, { gamepad: true }))
    yield* Effect.addFinalizer(() => Effect.sync(() => stop.forEach(off => off())))

    const menus = cursors(element, page, keys.taken, message => { Effect.runForkWith(services)(Effect.logWarning(message)) })
    yield* Effect.addFinalizer(() => Effect.sync(menus.close))

    let latest = page.frame()
    const spot = { source: "", node: page.root.id }, path = placeOf(page.root)
    const shows = (frame: Frame): Shows => ({ frame, spot, path })
    const root = yield* Effect.provideService(HtmlHost.mountEffect(
      view.component as Component.Component<string, Shows, {}, never, Raised, never, Html.Elements>,
      shows(latest),
      element,
      {
        onEmit: raised => {
          // The game had this click already.
          if (keys.taken() && seats.pointed().length > 0) return
          answered = true
          page.raise(raised, win.event?.timeStamp)
        }, head: false
      }
    ), Painting, surfaces.service)

    // A development tool stops the clock. The host keeps asking for ticks, and each one is refused until it steps.
    let paused = false
    let due = 0
    const watchers: Watchers<Watcher> = new Map()
    let shown: number | undefined
    let steps = 0
    let past: Commits | undefined
    let drawnAt: number | undefined
    /** Put one tick on the page: an earlier one a tool asked for, or the newest. */
    const present = (at?: Commits) => {
      latest = page.frame(at)
      past = at
      root.setProps(shows(latest))
      menus.sync()
    }
    const step = 1000 * (options.clock ?? sixty).dt
    const beat = (end?: number) => Effect.gen(function*() {
      if (paused) {
        if (due === 0) return
        due--
      }
      const started = watchers.size === 0 ? undefined : performance.now()
      keys.settle()
      yield* page.beat(seats.frames(devices.gamepads(), end === undefined ? undefined : time => (end - time) / step), end)
      if (started !== undefined) {
        const ms = performance.now() - started
        for (const one of watchers.values()) one.ticked?.(page.tick, ms)
      }
      steps++
      seats.refresh()
      present()
    })
    const tick = beat()
    yield* Effect.orDie(tick)
    const clock: Clock = {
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
        // The first tool starts the count, so what ran before it came is not in its first frame.
        if (watchers.size === 0) {
          shown = undefined
          steps = 0
        }
        return join(watchers, listener)
      }
    }
    const controls: Controls = {
      seats: input.seats.length, actions, hold: seats.hold, tell: (seat, message) => page.act(message, String(seat))
    }
    yield* registered({ page, clock, controls }, view.name)
    return {
      page,
      read: page.read,
      clock,
      controls,
      tick, tickAt: beat,
      tap: (seat, source) => void seats.tap(seat, source),
      draw(at, time) {
        const started = watchers.size === 0 ? undefined : performance.now()
        // What moves between two ticks stands still with a stopped clock, and a page that was hidden goes on where it was.
        const seconds = drawnAt === undefined ? 0 : Math.min(0.25, Math.max(0, time - drawnAt) / 1000)
        drawnAt = time
        page.showing(time, () => {
          if (!paused) page.display(seconds)
          // Display time goes on while the clock stands still, and a stopped game must not move with it.
          surfaces.draw(paused ? { ...at, alpha: 1 } : at, time, latest)
        })
        if (started !== undefined) {
          const frame: Drawn = {
            tick: page.tick,
            intervalMs: shown === undefined ? null : time - shown,
            drawMs: performance.now() - started,
            steps,
            dropped: at.dropped,
            backlog: at.backlog
          }
          shown = time
          for (const one of watchers.values()) one.drawn?.(frame)
        }
        steps = 0
        return surfaces.failure
      }
    }
  }))) as Effect.Effect<Handle<E, PR, RootOf<V>>, never, Exclude<Needs<V>, Hosted> | Scope.Scope>
}

/**
 * Mount a page under an element and run it at a fixed rate until the scope closes. A page that gets hidden
 * runs two last ticks and then stops the clock. `Input.layer` says what drives the actions of the page, and `Input.layerSeats` does so for several seats. What a node forks lives as long as the node, and it finds the services this Effect was given.
 *
 * @category Hosts
 * @since 1.0.0-alpha.3
 */
export function run<V extends Root<unknown>, E = never, PR = never>(
  view: V, element: Element, ...given: Given<V, Options<E, PR>>
): Effect.Effect<never, Asset.LoadError | Unavailable, Exclude<Needs<V>, Hosted> | Scope.Scope | PR> {
  return Effect.gen(function*() {
    const handle = yield* attach<V, E, PR>(view, element, ...given)
    return yield* drive(handle, element, given[0] as Options<E, PR> | undefined)
  }) as Effect.Effect<never, Asset.LoadError | Unavailable, Exclude<Needs<V>, Hosted> | Scope.Scope | PR>
}

/**
 * Run a page that `attach` mounted at a fixed rate until the scope closes, which is what `run` does with the handle it
 * keeps. A page that needs the handle too, such as one that profiles itself, attaches and drives it here.
 *
 * @category Hosts
 * @since 1.0.0-alpha.3
 */
export function drive<E, PR>(
  handle: Handle<E, PR>, element: Element, options: Pick<Options<E, PR>, "clock"> = {}
): Effect.Effect<never, Asset.LoadError | Unavailable, Scope.Scope | PR> {
  return overheard(reported(Effect.gen(function*() {
    const win = element.ownerDocument.defaultView!
    const rate = options.clock ?? sixty, clock = Tick.driver(rate)
    // One that opens hidden has heard so in its first tick.
    let told = win.document.hidden
    const next = animationFrame(win, () => told)
    // A tick that fails is a bug in the game, so it ends the run instead of failing again on every frame.
    return yield* Effect.forever(Effect.gen(function*() {
      const time = yield* next
      if (win.document.hidden) {
        clock.reset()
        if (told) return
        told = true
        for (let beat = 0; beat < lastBeats; beat++) yield* Effect.orDie(handle.tick)
        return
      }
      if (time === undefined) return
      told = false
      const timing = clock.advance(time)
      for (let step = 0; step < timing.steps; step++) yield* Effect.orDie(handle.tickAt(timing.due + step * 1000 * rate.dt))
      const failed = handle.draw(timing, time)
      // A node that throws while it draws is a bug in the game, so it ends the run instead of failing every frame.
      // A missing asset or a machine without the renderer is not: it ends the run with its own error.
      if (failed) return yield* failed._tag === "PaintFailed" ? Effect.die(failed) : Effect.fail(failed)
      // It waits for the display in each turn. To yield as well would leave a gap in which nobody hears that the page is hidden.
    }), { disableYield: true })
  }))) as Effect.Effect<never, Asset.LoadError | Unavailable, Scope.Scope | PR>
}
