import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import type * as Scope from "effect/Scope"
import { Host, type Controlled } from "../browser/controls.js"
import { Trace, type Source } from "../internal/trace.js"
import { RecordingError, type Recording } from "../replay/format.js"
import { history } from "./history.js"
import { overlay } from "./overlay.js"
import type * as Profiler from "./Profiler.js"
import type * as Collisions from "./Collisions.js"
import { recorder } from "./recorder.js"
import type { Tab } from "./views.js"

export interface Options {
  /** Start expanded. Defaults to the corner launcher. */
  readonly open?: boolean
  readonly tab?: Tab | "profile"
  /** Disable timing when a separate profiler owns this session. */
  readonly profile?: false | Omit<Profiler.Options, "maxTicks">
  /** Enable the collider toggle on a BrowserHost. */
  readonly collisions?: Collisions.Options
  readonly position?: "TopLeft" | "TopRight" | "BottomLeft" | "BottomRight"
  /** Number of completed ticks to keep alongside the starting state. Defaults to 300. */
  readonly maxTicks?: number
  /** Compatibility key for exported replays. */
  readonly build?: string
  /** Defaults to the canvas's owner document or the global document. */
  readonly document?: Document
}

export class Unavailable extends Data.TaggedError("InspectorUnavailable")<{ readonly cause: unknown }> {}

export interface Handle {
  readonly open: Effect.Effect<void>
  /** Minimize the panel and resume the browser host. History continues to accumulate. */
  readonly close: Effect.Effect<void>
  /** Capture the selected state, or the most recent committed tick when following live. */
  readonly checkpoint: Effect.Effect<string, RecordingError>
  /** Export the whole retained window, including ticks after the selection. */
  readonly recording: Effect.Effect<Recording, RecordingError>
  /** The displayed window. Absent if profiling was disabled. */
  readonly profile: Effect.Effect<Profiler.Report | undefined, RecordingError>
  /** Detach and discard history. Also runs automatically at scope exit. */
  readonly stop: Effect.Effect<void>
}

const attached = new WeakSet<Source[typeof Trace]>()

function attach(source: Source, options: Options): Handle {
  const trace = source[Trace]
  if (attached.has(trace)) throw new Error("An inspector is already attached to this game")
  const host = (source as Source & Partial<Controlled>)[Host]
  const doc = options.document ?? host?.canvas.ownerDocument ?? globalThis.document
  if (!doc?.body || !doc.defaultView) throw new Error("Expected a mounted browser document")
  const frame = doc.createElement("iframe")
  frame.title = "Arcadekit inspector"
  frame.dataset.arcadekitInspector = ""
  frame.style.cssText = "position:fixed;z-index:2147483647;border:0;margin:0;padding:0;color-scheme:normal;" +
    "box-shadow:0 12px 48px #03081350,0 2px 8px #03081338;"
  const log = history(source, options.maxTicks ?? 300)
  let panel: ReturnType<typeof overlay> | undefined
  let profile: ReturnType<typeof recorder> | undefined
  try {
    if (options.profile !== false) profile = recorder(source, { ...options.profile, maxTicks: options.maxTicks ?? 300 })
    doc.body.append(frame)
    panel = overlay(frame, log, host, options, profile)
    attached.add(trace)
  } catch (cause) {
    profile?.close()
    log.close()
    frame.remove()
    throw cause
  }

  const capture = <A>(read: (view: ReturnType<typeof overlay>) => A) => Effect.try({
    try: () => {
      if (!panel) throw new Error("Inspector has stopped")
      return read(panel)
    },
    catch: cause => cause instanceof RecordingError ? cause : new RecordingError({ cause })
  })
  return {
    open: Effect.sync(() => panel?.show(true)),
    close: Effect.sync(() => panel?.show(false)),
    recording: capture(view => view.recording()),
    profile: capture(view => view.profile()),
    checkpoint: capture(view => view.checkpoint()),
    stop: Effect.sync(() => {
      if (!panel) return
      attached.delete(trace)
      profile?.close()
      panel.dispose()
      panel = undefined
    })
  }
}

/** Observe a running session or browser host in a local, scoped overlay. No connection or server is needed. */
export function mount(source: Source, options: Options = {}): Effect.Effect<Handle, Unavailable, Scope.Scope> {
  return Effect.acquireRelease(
    Effect.try({ try: () => attach(source, options), catch: cause => new Unavailable({ cause }) }),
    handle => handle.stop
  )
}

export const layer = (source: Source, options?: Options) => Layer.effectDiscard(mount(source, options))
