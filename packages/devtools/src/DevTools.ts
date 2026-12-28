/**
 * A local overlay over the running games: the nodes of a page and of each session on it, their ECS worlds, what every
 * tick carried, a scrubbable window of commits, the profile, the collision lines, and the checkpoints and recordings it
 * can export. A page keeps no past, so only its sessions go back.
 *
 * An agent can read and pause the same games, through a local `DevToolsServer` or in a browser with WebMCP. Without
 * either, nothing leaves the page. It watches through the probe of a session, so a game nobody inspects pays nothing.
 */
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import type * as Scope from "effect/Scope"
import { Inspect } from "arcadekit/inspect"
import type { Replay } from "arcadekit/replay"
import type * as Collisions from "./Collisions.js"
import type * as Profiler from "./Profiler.js"
import { dock } from "./dock.js"
import { attach as attachLayer, claimed } from "./attached.js"
import type { Game } from "./games.js"
import { type AgentOptions, hub } from "./hub.js"
import type { Log } from "./logs.js"
import { notice } from "./notice.js"
import { type Panel, panel } from "./overlay.js"
import { picker } from "./picker.js"
import type { Source } from "./source.js"
import type { Tab } from "./views.js"

export type { Log, Source }

export interface Options extends AgentOptions {
  /** Start expanded. Defaults to the corner launcher. */
  readonly open?: boolean
  readonly tab?: Tab | "profile"
  /** Draw the solvers of the selected tick over the game's own canvas. */
  readonly collisions?: Collisions.Options
  readonly position?: "TopLeft" | "TopRight" | "BottomLeft" | "BottomRight"
  /** How many ticks to keep of each game. Defaults to 300. */
  readonly maxTicks?: number
  /** Simulation steps per second, for the budget. A page says its own rate, and a bare session has the one of its game. */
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
export class Unavailable extends Data.TaggedError("DevToolsUnavailable")<{ readonly cause: unknown }> {}

/** Reading the panel failed: it shows no game, the page runs no session, or a commit could not be encoded. */
export class ReadFailed extends Data.TaggedError("DevToolsReadFailed")<{ readonly cause: unknown }> {}

export interface Service {
  /** Expand the panel. Without a game to show, the next one finds it open. */
  readonly open: Effect.Effect<void>
  /** Minimize the panel, and resume the game that it paused. The window keeps filling. */
  readonly close: Effect.Effect<void>
  /** A checkpoint of the selected session at the selected tick. */
  readonly checkpoint: Effect.Effect<string, ReadFailed>
  /** The recording of the selected session, which has one only when it was opened with `record`. */
  readonly recording: Effect.Effect<Replay.Recording, ReadFailed>
  readonly profile: Effect.Effect<Profiler.Report, ReadFailed>
  /**
   * What the games logged, oldest first: the last thousand entries of all of them, the games that are over too. It
   * needs no logger in the program, and a tick that a rollback ran again is in it once.
   */
  readonly logs: Effect.Effect<readonly Log[]>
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
 * import { DevTools } from "@arcadekit/devtools"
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
 *   const devtools = yield* DevTools.DevTools
 *   const session = yield* Session.run(Node.simulation(Counter))
 *   yield* devtools.watch(session)
 *   yield* session.tick()
 *   return yield* devtools.profile
 * }).pipe(Effect.scoped, Effect.provide(DevTools.layer({ open: true })))
 * ```
 *
 * @category DevTools
 * @since 1.0.0-alpha.3
 */
export class DevTools extends Context.Service<DevTools, Service>()("@arcadekit/devtools/DevTools") {}

function start(options: Options) {
  const doc = options.document ?? globalThis.document
  if (!doc?.body || !doc.defaultView) throw new Error("Expected a mounted browser document")
  const { games: { all, fail, logs, sources, stop }, reach } = hub(options, {
    came(game) {
      if (view) parts.show(selected, view.at)
      else select(game)
    },
    left(game, rest) {
      if (game === selected) follow(rest)
      else parts.show(selected, view?.at ?? "")
    }
  }, doc)
  const frame = dock(doc, options)
  const parts = picker(frame.doc, all, ({ game, at }) => {
    if (game === selected && view) view.look(at)
    else select(game, at)
  })
  let selected: Game | undefined
  /** The panel of the selected game. There is none without a game, or when it failed on this one. */
  let view: Panel | undefined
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
    if (game && !("broken" in game.kept)) {
      try {
        view = panel(frame, game.source, game.kept, settings, at, part => parts.show(game, part))
        return
      } catch (cause) {
        fail(game, cause)
      }
    }
    if (game && "broken" in game.kept) notice(frame, "The inspector failed on this game", game.kept.broken)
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

  const show = (open: boolean) => Effect.sync(() => { if (!stopped) frame.show(open) })
  const read = <A>(from: (view: Panel) => A) =>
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
    logs: Effect.sync(logs),
    watch: source => Effect.asVoid(
      Effect.acquireRelease(Effect.sync(() => sources.register(source)), (leave, exit) => Effect.sync(() => leave(exit))))
  }

  select(undefined)
  return {
    service, sources, reach,
    stop() {
      stopped = true
      leave()
      stop()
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
 * import { DevTools } from "@arcadekit/devtools"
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
 *     Effect.provide(debug ? DevTools.layer({ open: true }) : Layer.empty), Effect.scoped
 *   )
 * ```
 *
 * @category DevTools
 * @since 1.0.0-alpha.3
 */
export const layer = (options: Options = {}): Layer.Layer<DevTools, Unavailable> => Layer.effectContext(Effect.gen(function*() {
  yield* claimed
  const { reach, service, sources } = yield* Effect.acquireRelease(
    Effect.try({ try: () => start(options), catch: cause => new Unavailable({ cause }) }),
    ({ stop }) => Effect.sync(stop)
  )
  yield* reach
  return Context.make(DevTools, service).pipe(Context.add(Inspect.Sources, sources))
}))

/**
 * Open the panel for every game of the page that is given no tools of its own, for as long as the page lives. The Vite
 * plugin calls it in a module of its own, so the program does not have to know. A `DevTools.layer` that is built later
 * takes its place.
 *
 * @category DevTools
 * @since 1.0.0-alpha.3
 */
export const attach = (options?: Options): void => attachLayer(layer(options))
