/**
 * A local overlay over the running games: the nodes of a page and of each session on it, their ECS worlds, what every
 * tick carried, a scrubbable window of commits, the profile, the collision lines, and the checkpoints and recordings it
 * can export. A page keeps no past, so only its sessions go back.
 *
 * Nothing is sent anywhere and no server is needed. It watches through the probe of a session, so a game
 * nobody inspects pays nothing.
 */
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import type * as Scope from "effect/Scope"
import { Sources } from "../internal/sources.js"
import type { Recording } from "../replay/recording.js"
import type * as Collisions from "./Collisions.js"
import type * as Profiler from "./Profiler.js"
import { dock } from "./dock.js"
import { notice } from "./notice.js"
import { panel } from "./overlay.js"
import { distinct, type Game, picker } from "./picker.js"
import { nameOf, type Source } from "./source.js"
import { sizeOf, track } from "./tracking.js"
import type { Tab } from "./views.js"

export type { Source }

export interface Options {
  /** Start expanded. Defaults to the corner launcher. */
  readonly open?: boolean
  readonly tab?: Tab | "profile"
  /** Draw the solvers of the selected tick over the game's own canvas. */
  readonly collisions?: Collisions.Options
  readonly position?: "TopLeft" | "TopRight" | "BottomLeft" | "BottomRight"
  /** How many ticks to keep of each game. Defaults to 300. */
  readonly maxTicks?: number
  /** Simulation steps per second, for the budget. A host says its own rate; a bare session defaults to 60. */
  readonly hz?: number
  /** Monotonic clock in milliseconds. Defaults to performance.now(). */
  readonly now?: () => number
  /** Bytes used by the JS heap. Defaults to performance.memory where it exists. */
  readonly heapUsed?: () => number | undefined
  /** Traffic totals, usually `Profiler.traffic().read`. */
  readonly network?: () => Profiler.Network
  /** Defaults to the global document. */
  readonly document?: Document
}

/** There is no browser document to show the panel in, or an option has a value that cannot be. */
export class Unavailable extends Data.TaggedError("InspectorUnavailable")<{ readonly cause: unknown }> {}

/** Reading the panel failed: it shows no game, the page runs no session, or a commit could not be encoded. */
export class ReadFailed extends Data.TaggedError("InspectorReadFailed")<{ readonly cause: unknown }> {}

export interface Service {
  /** Expand the panel. Without a game to show, the next one finds it open. */
  readonly open: Effect.Effect<void>
  /** Minimize the panel, and resume the game that it paused. The window keeps filling. */
  readonly close: Effect.Effect<void>
  /** A checkpoint of the selected session at the selected tick. */
  readonly checkpoint: Effect.Effect<string, ReadFailed>
  /** The recording of the selected session, which has one only when it was opened with `record`. */
  readonly recording: Effect.Effect<Recording, ReadFailed>
  readonly profile: Effect.Effect<Profiler.Report, ReadFailed>
  /**
   * Add a game that no `Browser` host runs, such as a session a test steps, until the scope closes. The panel shows it
   * at once when it has no other game, and lists it in its picker otherwise.
   */
  readonly watch: (source: Source) => Effect.Effect<void, never, Scope.Scope>
}

/**
 * The panel that `layer` provides, for a program that reads it or gives it a session of its own.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Session } from "arcadekit"
 * import { Inspector } from "arcadekit/inspector"
 *
 * class Counter extends Node.Service<Counter>()("Counter", {
 *   make: Effect.gen(function*() {
 *     const ticks = yield* Node.state(0)
 *     yield* Node.process(ticks.update(n => n + 1))
 *     return { ticks: ticks.get }
 *   })
 * }) {}
 *
 * export const profile = Effect.gen(function*() {
 *   const inspector = yield* Inspector.Inspector
 *   const session = yield* Session.run(Node.simulation(Counter))
 *   yield* inspector.watch(session)
 *   yield* session.tick()
 *   return yield* inspector.profile
 * }).pipe(Effect.scoped, Effect.provide(Inspector.layer({ open: true })))
 * ```
 *
 * @category Inspector
 * @since 1.0.0-alpha.3
 */
export class Inspector extends Context.Service<Inspector, Service>()("arcadekit/Inspector/Inspector") {}

function attach(options: Options) {
  const doc = options.document ?? globalThis.document
  if (!doc?.body || !doc.defaultView) throw new Error("Expected a mounted browser document")
  sizeOf(options)
  /** Every game there is, in the order in which they came. */
  const games = new Set<Game>()
  const frame = dock(doc, options)
  const parts = picker(frame.doc, games, ({ game, at }) => {
    if (game === selected && view) view.look(at)
    else select(game, at)
  })
  let selected: Game | undefined
  /** The panel of the selected game. There is none without a game, or when it failed on this one. */
  let view: ReturnType<typeof panel> | undefined
  let settings = options
  let stopped = false

  function leave() {
    if (!view) return
    settings = view.settings
    view.dispose()
    view = undefined
  }

  /** Show a part of a game, or say why the window shows none. It never throws into the host of the game. */
  function select(game: Game | undefined, at = "") {
    leave()
    selected = game
    if (game && !("broken" in game.tracked)) {
      try {
        view = panel(frame, game.source, game.tracked, settings, at, part => parts.show(game, part))
        return
      } catch (cause) {
        fail(game, cause)
      }
    }
    if (game && "broken" in game.tracked) notice(frame, "The inspector failed on this game", game.tracked.broken)
    else notice(frame, "Nothing to inspect", "The panel shows a game as soon as one runs.")
    parts.show(game, "")
  }

  /** Select the first of these games that the panel does not fail on, or else the first one. */
  function follow(order: readonly Game[]) {
    for (const game of order) {
      select(game)
      if (view) return
    }
    select(order[0])
  }

  function close({ tracked }: Game) {
    if (!("broken" in tracked)) tracked.close()
  }

  /** Give up on a game, which runs on without the inspector. */
  function fail(game: Game, cause: unknown) {
    try {
      close(game)
    } catch {
      // It has let go of the game by now. What it could not read is why it failed.
    }
    game.tracked = { broken: cause instanceof Error ? cause.message : String(cause) }
  }

  const sources: Sources = {
    register(source) {
      if (stopped) return () => {}
      const game: Game = { source, name: distinct(nameOf(source), games), tracked: { broken: "" } }
      try {
        game.tracked = track(source, { ...options, log: true })
      } catch (cause) {
        fail(game, cause)
      }
      games.add(game)
      if (view) parts.show(selected, view.at)
      else select(game)
      return () => {
        if (!games.has(game)) return
        const order = [...games], index = order.indexOf(game)
        games.delete(game)
        if (game === selected) follow([...order.slice(index + 1), ...order.slice(0, index)])
        else parts.show(selected, view?.at ?? "")
        close(game)
      }
    }
  }

  const show = (open: boolean) => Effect.sync(() => { if (!stopped) frame.show(open) })
  const read = <A>(from: (view: ReturnType<typeof panel>) => A) =>
    Effect.try({
      try: () => {
        if (!view) throw new Error("The panel shows no game")
        return from(view)
      },
      catch: cause => new ReadFailed({ cause })
    })
  const service: Service = {
    open: show(true),
    close: show(false),
    checkpoint: read(it => it.checkpoint()),
    recording: read(it => it.recording()),
    profile: read(it => it.report()),
    watch: source => Effect.asVoid(
      Effect.acquireRelease(Effect.sync(() => sources.register(source)), leave => Effect.sync(leave)))
  }

  select(undefined)
  return {
    service, sources,
    stop() {
      stopped = true
      leave()
      for (const game of games) close(game)
      games.clear()
      frame.remove()
    }
  }
}

/**
 * A panel over the games of a program. `Browser.run` and `Browser.attach` find it in the services they are given, so
 * nothing else changes in a page that is inspected. A session that no page holds joins with the `watch` of the service.
 *
 * The panel lists every game that runs under the layer and keeps the ticks of each. It shows the one that is selected,
 * the first to begin with, and the next one when that is over. Other tools, such as a `Profiler`, can watch the same
 * game.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect"
 * import { Node } from "arcadekit"
 * import { Browser } from "arcadekit/browser"
 * import { Inspector } from "arcadekit/inspector"
 *
 * class Door extends Node.Service<Door>()("Door", {
 *   make: Effect.gen(function*() {
 *     const open = yield* Node.state(false)
 *     return { open: open.get, toggle: open.update(now => !now) }
 *   })
 * }) {}
 * const DoorView = Browser.node(Door, Effect.fn(function*(h, door) {
 *   return h.button.on("click", door.toggle).children((yield* door.open) ? "Close" : "Open")
 * }))
 *
 * export const play = (element: Element, debug: boolean) =>
 *   Browser.run(DoorView, element).pipe(
 *     Effect.provide(debug ? Inspector.layer({ open: true }) : Layer.empty), Effect.scoped
 *   )
 * ```
 *
 * @category Inspector
 * @since 1.0.0-alpha.3
 */
export const layer = (options: Options = {}): Layer.Layer<Inspector, Unavailable> =>
  Layer.effectContext(Effect.map(
    Effect.acquireRelease(
      Effect.try({ try: () => attach(options), catch: cause => new Unavailable({ cause }) }),
      ({ stop }) => Effect.sync(stop)
    ),
    ({ service, sources }) => Context.make(Inspector, service).pipe(Context.add(Sources, sources))
  ))
