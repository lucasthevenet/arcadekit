/**
 * A local overlay over a running game: the nodes of the page and of each session on it, their ECS worlds, what every
 * tick carried, a scrubbable window of commits, the profile, the collision lines, and the checkpoints and recordings it
 * can export. A page keeps no past, so only its sessions go back.
 *
 * Nothing is sent anywhere and no server is needed. It watches through the probe of a session, so a game
 * nobody inspects pays nothing.
 */
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import type * as Scope from "effect/Scope"
import type { Recording } from "../replay/recording.js"
import type * as Collisions from "./Collisions.js"
import type * as Profiler from "./Profiler.js"
import { panel } from "./overlay.js"
import type { Source } from "./source.js"
import { track } from "./tracking.js"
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

export class Unavailable extends Data.TaggedError("InspectorUnavailable")<{ readonly cause: unknown }> {}

/** Reading the panel failed: no session was selected, or a commit could not be encoded. */
export class ReadFailed extends Data.TaggedError("InspectorReadFailed")<{ readonly cause: unknown }> {}

export interface Handle {
  readonly open: Effect.Effect<void>
  /** Minimize the panel and resume the game. The window keeps filling. */
  readonly close: Effect.Effect<void>
  /** A checkpoint of the selected session at the selected tick. */
  readonly checkpoint: Effect.Effect<string, ReadFailed>
  /** The recording of the selected session, which has one only when it was opened with `record`. */
  readonly recording: Effect.Effect<Recording, ReadFailed>
  readonly profile: Effect.Effect<Profiler.Report, ReadFailed>
  /** Detach and discard the window. Also runs at scope exit. */
  readonly stop: Effect.Effect<void>
}

function attach(source: Source, options: Options): Handle {
  const doc = options.document ?? globalThis.document
  if (!doc?.body || !doc.defaultView) throw new Error("Expected a mounted browser document")
  const host = doc.createElement("iframe")
  host.title = "Arcadekit inspector"
  host.dataset.arcadekitInspector = ""
  host.style.cssText = "position:fixed;z-index:2147483647;border:0;margin:0;padding:0;color-scheme:normal;" +
    "box-shadow:0 12px 48px #03081350,0 2px 8px #03081338;"
  const tracked = track(source, { ...options, log: true })
  let view: ReturnType<typeof panel> | undefined
  try {
    doc.body.append(host)
    view = panel(host, source, tracked, options)
  } catch (cause) {
    tracked.close()
    host.remove()
    throw cause
  }

  const read = <A>(from: (view: ReturnType<typeof panel>) => A) =>
    Effect.try({
      try: () => {
        if (!view) throw new Error("The inspector has stopped")
        return from(view)
      },
      catch: cause => new ReadFailed({ cause })
    })
  return {
    open: Effect.sync(() => view?.show(true)),
    close: Effect.sync(() => view?.show(false)),
    checkpoint: read(it => it.checkpoint()),
    recording: read(it => it.recording()),
    profile: read(it => it.report()),
    stop: Effect.sync(() => {
      if (!view) return
      view.dispose()
      view = undefined
      tracked.close()
    })
  }
}

/**
 * Watch a mounted page or a running session until the scope closes.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Session } from "arcadekit"
 * import { Inspector } from "arcadekit/inspector"
 *
 * class Counter extends Node.Service<Counter>()("Counter", {
 *   make: Effect.fnUntraced(function*() {
 *     const ticks = yield* Node.state(0)
 *     yield* Node.process(ticks.update(n => n + 1))
 *     return { ticks: ticks.get }
 *   })
 * }) {}
 *
 * export const watched = Effect.scoped(Effect.gen(function*() {
 *   const session = yield* Session.run(Session.local(Node.simulation(Counter)))
 *   yield* Inspector.mount(session, { open: true })
 *   yield* session.tick()
 * }))
 * ```
 *
 * @category Inspector
 * @since 1.0.0-alpha.3
 */
export function mount(source: Source, options: Options = {}): Effect.Effect<Handle, Unavailable, Scope.Scope> {
  return Effect.acquireRelease(
    Effect.try({ try: () => attach(source, options), catch: cause => new Unavailable({ cause }) }),
    handle => handle.stop
  )
}

/**
 * The same panel as a layer, for a page that builds its host in one.
 *
 * @category Inspector
 * @since 1.0.0-alpha.3
 */
export const layer = (source: Source, options?: Options) => Layer.effectDiscard(mount(source, options))
