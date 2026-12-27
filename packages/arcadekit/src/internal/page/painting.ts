/**
 * The surfaces of a page: what a host keeps of them, how one follows its node from beat to beat, and how a renderer opens
 * the canvas of one. What is drawn on it is not said here.
 */
import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import { Html } from "effect/ui/html"
import { Asset } from "../../assets/index.js"
import type { Device, PanelSize, Size } from "../../browser/Renderer.js"
import { fill } from "../canvas.js"
import { NodeFailed, Unavailable } from "../errors.js"
import { Props, Raised } from "./screen.js"
import { find, type Frame } from "./views.js"

/** Where the display is between the previous commit and the latest one. */
export interface Timing {
  readonly alpha: number
  readonly dropped: number
  readonly backlog: number
  /** Milliseconds the previous draw of this surface took, which is what adaptive quality measures. Zero at first. */
  readonly cost?: number
  /** Milliseconds the graphics card needed for the newest draw of this surface that it has finished and timed. */
  readonly gpuCost?: number | undefined
}

/** Check what a surface is asked for, before it is on a page. */
export function checked(size: PanelSize | undefined, crossfadeMs: number) {
  if (size && size !== "fill" && (size.length !== 2 || !size.every(n => Number.isSafeInteger(n) && n > 0))) {
    throw new RangeError("Invalid surface size")
  }
  if (!Number.isFinite(crossfadeMs) || crossfadeMs < 0) throw new RangeError("Expected a nonnegative crossfade duration")
}

/** What the page tells the element of a surface, and what that passes on. */
export const control = (name: string) =>
  Html.component({ name, model: Schema.Struct({}), props: Props, message: Raised, events: Raised })
    .logic({ init: () => ({}), update: ($, message) => $.emit(message) })

/** The least a draw costs. A browser rounds its clock, and zero is what a node reads when nothing was drawn. */
export const leastCost = 0.001

/** A node threw while a surface drew it. The host stops rather than failing again on every frame. */
export class PaintFailed extends Data.TaggedError("PaintFailed")<{
  /** The class of the node whose surface it was. */
  readonly node: string
  readonly cause: unknown
}> {
  override get message() { return `The surface of ${this.node} failed while drawing` }
}

/** Why a host stops drawing. Only `PaintFailed` is a bug in the game. */
export type Failure = PaintFailed | Asset.LoadError | Unavailable

/** One mounted surface of the tree. */
export interface Surface {
  readonly element: HTMLElement
  /** Paint its node as the newest beat left it. */
  readonly draw: (at: Timing, time: number, latest: Frame) => void
}

/**
 * The surfaces of one host. A surface registers itself here when its element is mounted, and the host draws
 * every registered surface once per animation frame.
 */
export class Painting extends Context.Service<Painting, {
  readonly add: (surface: Surface) => Effect.Effect<void, never, Scope.Scope>
  readonly fail: (error: Failure) => void
  /** Do what a view in a surface asked for. */
  readonly raise: (raised: Raised) => void
  /** Closes after every surface of this host. A renderer keeps what its surfaces share in it. */
  readonly host: Scope.Scope
  /** Follow a surface that fills the element around it, for as long as the scope lives. */
  readonly fill: (
    element: HTMLElement
  ) => Effect.Effect<Pick<ReturnType<typeof fill>, "size" | "shown">, never, Scope.Scope>
}>()("arcadekit/Painting") {}

/**
 * Open a registry for one host. `draw` paints every mounted surface in mount order. `resized` hears that one that
 * fills its element has another size, before it is drawn at that size.
 */
export function painting(resized: () => void, host: Scope.Scope, raise: (raised: Raised) => void) {
  const surfaces = new Set<Surface>()
  let failure: Failure | undefined, shown = false
  let newest: Parameters<Surface["draw"]> | undefined
  const service = Painting.of({
    fail: error => { failure ??= error },
    host, raise,
    fill: element =>
      Effect.acquireRelease(
        Effect.sync(() => {
          return fill(element, () => {
            resized()
            // The page is about to show this surface at its new size, so draw the newest frame again at that size.
            for (const surface of surfaces) if (newest && surface.element === element) surface.draw(...newest)
          })
        }),
        one => Effect.sync(() => one.stop())
      ),
    add: surface =>
      Effect.acquireRelease(
        Effect.sync(() => {
          shown = true
          surfaces.add(surface)
        }),
        () => Effect.sync(() => void surfaces.delete(surface))
      )
  })
  return {
    service,
    get failure() { return failure },
    /** Whether the page has had a surface yet. */
    get shown() { return shown },
    draw(...frame: Parameters<Surface["draw"]>) {
      newest = frame
      for (const surface of surfaces) surface.draw(...frame)
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// One surface
// ---------------------------------------------------------------------------------------------------------------------

/** What a surface mounts with: the beat, and the node in it. */
export type Shows = Pick<typeof Props.Type, "frame" | "spot">

/** What a surface knows once it has a size. */
export interface Opened {
  readonly registry: Painting["Service"]
  /** The size now, in logical units. */
  readonly sized: () => Size
}
/** One frame of a surface. `cost` is what the one before it took. */
export interface Drawn extends Shows {
  readonly at: Timing & { readonly cost: number }
  readonly size: Size
  readonly time: number
}

/**
 * Keep an element of the page drawn for as long as it is there. `open` runs once the element has a size, and gives what
 * runs once per displayed frame. Whatever goes wrong ends the page with the reason.
 */
export const surfaced = <E, R>(
  element: HTMLElement, first: Shows, changes: Stream.Stream<Shows>, { type: name, size }: { readonly type: string; readonly size: PanelSize },
  open: (on: Opened, shows: Shows) => Effect.Effect<(frame: Drawn) => void, E, R>
) => Effect.gen(function*() {
  const registry = yield* Painting
  let { frame, spot } = first
  // The page hands new arguments over in a later task. A frame reads the newest beat itself, below.
  yield* Effect.forkScoped(
    Stream.runForEach(changes, next => Effect.sync(() => { ({ frame, spot } = next) })),
    { startImmediately: true }
  )
  yield* Effect.scoped(Effect.gen(function*() {
    // A finger that drags on a game must not scroll the page under it, unless the page says otherwise.
    if (getComputedStyle(element).touchAction === "auto") element.style.touchAction = "none"
    const filled = size === "fill" ? yield* registry.fill(element) : undefined
    // A device needs a size to start with, and a surface that nobody can see has nothing to draw.
    if (filled && !filled.size()) yield* Effect.promise(() => filled.shown)
    const sized = () => filled ? filled.size()! : size as Size
    const draw = yield* open({ registry, sized }, { frame, spot })
    // What the previous draw of this surface cost, so that a node can feed `Quality.adaptive` a real number.
    let cost = 0
    yield* registry.add({
      element,
      draw: (at, time, latest) => {
        const started = performance.now()
        // A frame ticks and draws in one go, so the page has not passed the new beat down yet. A node that is gone
        // keeps its last picture until the page drops it.
        if (find(latest.sources.get(spot.source)?.now.game, spot.node)) frame = latest
        else if (frame.sources.get(spot.source)?.now.game?.tree.page) return
        try {
          draw({ frame, spot, at: { ...at, cost }, size: sized(), time })
        } catch (cause) {
          registry.fail(failureOf(name, cause))
        } finally {
          cost = Math.max(performance.now() - started, leastCost)
        }
      }
    })
    yield* Effect.never
  })).pipe(Effect.catchCause(cause => failing(registry, name, cause)))
  return yield* Effect.never
})

/** End the page with the reason why a surface cannot go on. */
export function failing(registry: Painting["Service"], name: string, cause: Cause.Cause<unknown>) {
  if (Cause.hasInterruptsOnly(cause)) return Effect.void
  return Effect.sync(() => registry.fail(failureOf(name, Cause.squash(cause))))
}
/** A picture that could not be loaded and a machine without the renderer are no bugs, so they keep their own errors. */
function failureOf(name: string, cause: unknown): Failure {
  // A node that asks for what it could not load fails like any other, so the reason is inside.
  const reason = cause instanceof NodeFailed ? cause.cause : cause
  return reason instanceof Asset.LoadError || reason instanceof Unavailable ? reason : new PaintFailed({ node: name, cause })
}

/** Open the device of one canvas. One that fills its element needs a device that can take another size. */
export const opened = <N, R>(
  canvas: HTMLCanvasElement, { type: name, size }: { readonly type: string; readonly size: PanelSize },
  open: Effect.Effect<Device<N>, Unavailable, R>
) => Effect.gen(function*() {
  const device = yield* open
  if (size === "fill" && !device.resize) {
    return yield* new Unavailable({
      backend: name,
      cause: new Error("This renderer cannot follow the size of its element. Give the surface a fixed size, such as [1280, 720]")
    })
  }
  /**
   * What the drawing buffer was last made for. It changes right before a draw and never between two, because a
   * buffer is blank until it is drawn on.
   */
  let made: { readonly size: Size; readonly display: number } | undefined
  const fit = (size: Size) => {
    const display = canvas.ownerDocument.defaultView?.devicePixelRatio || 1
    if (made?.size === size && made.display === display) return
    made = { size, display }
    device.resize?.(size, display)
  }
  return {
    present(nodes: readonly N[], foreground: number, { size: now, time }: Pick<Drawn, "size" | "time">) {
      if (size === "fill") fit(now)
      device.present(nodes, foreground, time)
    },
    gpuCost() {
      const spent = device.gpuCost?.()
      return spent === undefined ? undefined : Math.max(spent, leastCost)
    }
  }
})
