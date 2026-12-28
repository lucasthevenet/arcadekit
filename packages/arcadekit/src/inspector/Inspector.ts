/**
 * A local overlay over a running game: the nodes of the page and of each session on it, their ECS worlds, what every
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
import { Watched } from "../internal/errors.js"
import { Sources } from "../internal/sources.js"
import type { Recording } from "../replay/recording.js"
import type * as Collisions from "./Collisions.js"
import type * as Profiler from "./Profiler.js"
import { type Dock, dock, type Placement } from "./dock.js"
import { notice } from "./notice.js"
import { panel } from "./overlay.js"
import type { Source } from "./source.js"
import { sizeOf, track, type Tracked } from "./tracking.js"
import type { Tab } from "./views.js"

export type { Source }

export interface Options {
  /** Start expanded. Defaults to the corner launcher. */
  readonly open?: boolean
  readonly tab?: Tab | "profile"
  /** Draw the solvers of the selected tick over the game's own canvas. */
  readonly collisions?: Collisions.Options
  readonly position?: "TopLeft" | "TopRight" | "BottomLeft" | "BottomRight"
  /** How many ticks to keep. Defaults to 300. */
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

/** Reading the panel failed: it follows no game, the page runs no session, or a commit could not be encoded. */
export class ReadFailed extends Data.TaggedError("InspectorReadFailed")<{ readonly cause: unknown }> {}

export interface Service {
  /** Expand the panel. Without a game to show, the next one finds it open. */
  readonly open: Effect.Effect<void>
  /** Minimize the panel and resume the game. The window keeps filling. */
  readonly close: Effect.Effect<void>
  /** A checkpoint of the selected session at the selected tick. */
  readonly checkpoint: Effect.Effect<string, ReadFailed>
  /** The recording of the selected session, which has one only when it was opened with `record`. */
  readonly recording: Effect.Effect<Recording, ReadFailed>
  readonly profile: Effect.Effect<Profiler.Report, ReadFailed>
  /**
   * Show a game that no `Browser` host runs, such as a session a test steps, until the scope closes. It waits its turn
   * behind the games that came before it.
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

/** One registration. A game that is registered twice waits behind itself. */
interface Game {
  readonly source: Source
  /** Why the panel failed on this game other than by another tool watching it. It is not asked again. */
  broken?: string
}

/** The game that the panel follows, and everything that goes when it does. */
interface Followed {
  readonly game: Game
  readonly tracked: Tracked
  readonly frame: Dock
  readonly view: ReturnType<typeof panel>
}

/** How long the panel waits before it asks a game again that another tool watched. */
const retryMs = 250

function attach(options: Options) {
  const doc = options.document ?? globalThis.document
  const win = doc?.defaultView
  if (!doc?.body || !win) throw new Error("Expected a mounted browser document")
  sizeOf(options)
  const placement: Placement = { open: options.open ?? false, corner: options.position ?? "BottomRight" }
  /** Every game there is, in the order in which they came. */
  const games = new Set<Game>()
  let followed: Followed | undefined
  /** In the place of the panel, while it follows no game. */
  let idle: ReturnType<typeof notice> | undefined
  let stopped = false

  function open(game: Game): Followed {
    const tracked = track(game.source, { ...options, log: true })
    const frame = dock(doc, placement)
    try {
      return { game, tracked, frame, view: panel(frame, game.source, tracked, options) }
    } catch (cause) {
      frame.remove()
      tracked.close()
      throw cause
    }
  }

  /** Follow the first game that lets the panel in, or say why there is none. It never throws into the host of one. */
  function follow() {
    if (stopped) return
    let why = "Nothing to inspect", next = "The panel follows a game as soon as one runs."
    for (const game of games) {
      if (game.broken === undefined) {
        try {
          followed = open(game)
          idle?.frame.remove()
          idle = undefined
          return
        } catch (cause) {
          if (cause instanceof Watched) {
            why = "Another tool watches this game"
            next = `${cause.message}. The panel follows the game when that tool stops.`
            continue
          }
          game.broken = cause instanceof Error ? cause.message : String(cause)
        }
      }
      if (why === "Nothing to inspect") {
        why = "The inspector failed on this game"
        next = game.broken
      }
    }
    idle ??= notice(dock(doc, placement))
    idle.say(why, next)
  }

  function leave() {
    if (!followed) return
    const { frame, tracked, view } = followed
    followed = undefined
    view.dispose()
    frame.remove()
    tracked.close()
  }

  const sources: Sources = {
    register(source) {
      const game: Game = { source }
      games.add(game)
      if (!followed) follow()
      return () => {
        games.delete(game)
        if (followed?.game === game) leave()
        if (!followed) follow()
      }
    }
  }

  const show = (open: boolean) => Effect.sync(() => (followed ?? idle)?.frame.show(open))
  const read = <A>(from: (view: Followed["view"]) => A) =>
    Effect.try({
      try: () => {
        if (!followed) throw new Error(idle?.title ?? "The inspector has stopped")
        return from(followed.view)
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

  follow()
  // No tool says when it lets go of a game, so the panel asks.
  const retry = win.setInterval(() => {
    if (!followed && [...games].some(game => game.broken === undefined)) follow()
  }, retryMs)
  return {
    service, sources,
    stop() {
      stopped = true
      win.clearInterval(retry)
      leave()
      idle?.frame.remove()
      idle = undefined
    }
  }
}

/**
 * A panel over the games of a program. `Browser.run` and `Browser.attach` find it in the services they are given, so
 * nothing else changes in a page that is inspected. A session that no page holds joins with the `watch` of the service.
 *
 * The panel follows the first game, and the next one when that is over. A game that another tool watches, such as a
 * `Profiler`, runs on, and the panel says so until the tool stops.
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
