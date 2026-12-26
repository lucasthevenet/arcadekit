/**
 * Views drawn by a renderer: a canvas, WebGL or WebGPU, beside the HTML of the page.
 *
 * A view says how one class of nodes looks. One with a `size` has a surface of its own, which the page mounts, and it
 * draws the nodes below its own with `h.nodes`. The host asks it once per displayed frame. The drawing itself is the
 * adapter's. This module adds the tree, where things are between two ticks, and the assets.
 */
import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as FiberSet from "effect/FiberSet"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import { Mount, type View as UiView } from "effect/ui"
import { Html } from "effect/ui/html"
import { Asset, type Manifest } from "../../assets/index.js"
import type { Adapter, Child, Content, Device, PanelSize, Parent, Size } from "../../browser/Renderer.js"
import type { View as Shared } from "../../replication/model.js"
import { fill } from "../canvas.js"
import { Unavailable } from "../errors.js"
import { hash } from "../kernel/records.js"
import type { Ref } from "../node/cell.js"
import { placeOf } from "../node/look.js"
import type { Live, Space, View } from "../node/tree.js"
import { leases, type Leases, type Values } from "./leases.js"
import type { Match, Watched } from "./match.js"
import { type HtmlView, Props, Raised, type Showing } from "./screen.js"
import {
  type AnyMatch, type Around, type Asked, type Drawable, draw, drawing, find, type Frame, nameOf, type Needing, type NeedsOf,
  type Offered, placed, rootOf, settledOf, type Spot
} from "./views.js"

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

/** The least a draw costs. A browser rounds its clock, and zero is what a view reads when nothing was drawn. */
const leastCost = 0.001

/** A painted view threw while drawing. The host stops rather than failing again on every frame. */
export class PaintFailed extends Data.TaggedError("PaintFailed")<{
  /** The class of the node whose view it was. */
  readonly node: string
  readonly cause: unknown
}> {
  override get message() { return `The view of ${this.node} failed while drawing` }
}

/** Why a host stops drawing. Only `PaintFailed` is a bug in the game. */
export type Failure = PaintFailed | Asset.LoadError | Unavailable

/** One mounted surface of the tree. */
export interface Surface {
  readonly canvas: HTMLCanvasElement
  /** Paint its node as the newest beat left it. */
  readonly draw: (at: Timing, time: number, latest: Frame) => void
}

/**
 * The surfaces of one host. A view registers itself here when its canvas is mounted, and the host draws
 * every registered surface once per animation frame.
 */
export class Painting extends Context.Service<Painting, {
  readonly add: (surface: Surface) => Effect.Effect<void, never, Scope.Scope>
  readonly fail: (error: Failure) => void
  /** Closes after every surface of this host. An adapter keeps what its surfaces share in it. */
  readonly host: Scope.Scope
  /** Follow the canvas of a view that fills its element, for as long as the scope lives. */
  readonly fill: (
    canvas: HTMLCanvasElement
  ) => Effect.Effect<Pick<ReturnType<typeof fill>, "size" | "shown">, never, Scope.Scope>
}>()("arcadekit/Painting") {}

/**
 * Open a registry for one host. `draw` paints every mounted surface in mount order. `resized` hears that a view that
 * fills its element has another size, before it is drawn at that size.
 */
export function painting(resized: () => void, host: Scope.Scope) {
  const surfaces = new Set<Surface>()
  let failure: Failure | undefined
  let newest: Parameters<Surface["draw"]> | undefined
  const service = Painting.of({
    fail: error => { failure ??= error },
    host,
    fill: canvas =>
      Effect.acquireRelease(
        Effect.sync(() => {
          return fill(canvas, () => {
            resized()
            // The page is about to show this canvas at its new size, so draw the newest frame again at that size.
            for (const surface of surfaces) if (newest && surface.canvas === canvas) surface.draw(...newest)
          })
        }),
        one => Effect.sync(() => one.stop())
      ),
    add: surface =>
      Effect.acquireRelease(
        Effect.sync(() => void surfaces.add(surface)),
        () => Effect.sync(() => void surfaces.delete(surface))
      )
  })
  return {
    service,
    get failure() { return failure },
    get mounted() { return surfaces.size },
    draw(...frame: Parameters<Surface["draw"]>) {
      newest = frame
      for (const surface of surfaces) surface.draw(...frame)
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// What a view is given
// ---------------------------------------------------------------------------------------------------------------------

/** Values between the last two ticks, as far as the display is from the one to the other. */
export interface Between<Shape> {
  /**
   * A number of this node, between the last two ticks. A value that was not there before, or a node of a page, is shown
   * as it is now.
   */
  readonly lerp: {
    (read: (node: Shape) => number | Effect.Effect<number, never, any>): number
    /** A number that a session `shows`. Nothing, while there is no match or no such number. */
    <M extends AnyMatch>(match: M, read: (model: ModelOf<M>) => number | undefined): number | undefined
  }
  /** The same with a function that mixes two values, such as the shorter way between two angles. */
  readonly between: {
    <A>(read: (node: Shape) => A | Effect.Effect<A, never, any>, mix: (previous: A, now: A, alpha: number) => A): A
    <M extends AnyMatch, A>(
      match: M, read: (model: ModelOf<M>) => A | undefined, mix: (previous: A, now: A, alpha: number) => A
    ): A | undefined
  }
}
/** What a session shows: the model of a game this machine runs, or the newest view of one it does not. */
export type ModelOf<M> = M extends Match<infer S> ? S["model"] : M extends Watched<infer S, infer V, infer O> ? Shared<S, V, O>
  : never

/** What the view of one node is given: the renderer's vocabulary, and where this node is. */
export type NodeHelper<H, N, P, Shape = unknown> = H & Around<Shape> & Between<Shape> & {
  /**
   * Where the node is in the game, between the last two ticks. A renderer that can place what a view returns has done so
   * already, and then a view draws around its own origin.
   */
  readonly pose: P
  /** Where another node is, between the last two ticks. Nothing, once it is gone. */
  readonly poseOf: (node: Ref) => P | undefined
  /** Where the display is between the previous tick and this one. */
  readonly alpha: number
  /**
   * The logical size of the surface. For one that fills its element it is the size of that element now, in CSS pixels,
   * which can have a fraction.
   */
  readonly size: Size
  /**
   * Draw the game of a session, such as one that this node of the page holds, with a view of the root of that game. It is
   * placed with this node. Nothing, while there is no match.
   */
  readonly session: <V extends NodeView<H, N, unknown>>(match: AnyMatch, view: V) => readonly Parent<N, V>[]
}

/** What a view with a surface of its own is given beside the rest. */
export type SurfaceHelper<H, N, P, Shape = unknown> = NodeHelper<H, N, P, Shape> & {
  /**
   * Draw every node below this one that has a view in this list, in tree order. Call it more than once for more than one
   * layer, such as shadows under everything. A renderer that keeps objects knows them by the view and the node, so a call
   * that comes and goes leaves those of the others alone.
   */
  readonly nodes: <const V extends readonly NodeView<H, N, unknown>[]>(...views: V) => readonly Parent<N, V[number]>[]
  readonly dropped: number
  readonly backlog: number
  /**
   * Milliseconds of processor time the previous draw of this surface took. Time on the graphics card is not in it.
   * Feed the larger of it and `h.gpuCost` to `Quality.adaptive` to scale the resolution. It is zero before the first
   * draw, and the controller skips a zero.
   */
  readonly cost: number
  /**
   * Milliseconds the graphics card needed for a recent draw of this surface. The number arrives some frames after
   * that draw, and stays until a newer one does. Not every draw is timed, and Canvas 2D never is.
   */
  readonly gpuCost: number | undefined
}

/** How one class of nodes looks to one renderer. */
export interface NodeView<in H, out N, out R = never> extends Needing<R> {
  readonly type: string
  readonly view: (h: H & never, node: never) => Content<N> | Effect.Effect<Content<N>, never, any>
  /**
   * Tells two views of one class apart, in the keys of what they draw and in the leases of what they load. A view that is
   * made while another one draws is a new one every time, so it goes by its class.
   */
  readonly id: string
  /** What the view loads before it draws anything. */
  readonly assets?: Manifest.Entries | undefined
  /** @internal */
  readonly adapter: Adapter<any, any, any, any>
}

/** A view with a surface of its own. It is a view of the page like any HTML one. */
export interface SurfaceView<in H, out N, out R = never> extends NodeView<H, N, R>, HtmlView<R> {
  readonly size: PanelSize
  /** What it draws at one moment, without a surface, for a test. */
  readonly paint: (frame: Frame, spot: Spot, at?: Partial<Timing>, size?: Size, assets?: Leases) => readonly N[]
}

// ---------------------------------------------------------------------------------------------------------------------
// One drawing
// ---------------------------------------------------------------------------------------------------------------------

interface Stood<P> {
  readonly type: string
  readonly pose: P
}
const stood = new WeakMap<object, Map<Space<any>, ReadonlyMap<number, Stood<any>>>>()

/** Where every node of one commit is. It is worked out once, while the tree is at that commit. */
function posesOf<P>(view: View<unknown>, space: Space<P>): ReadonlyMap<number, Stood<P>> {
  const known = stood.get(view.image) ?? new Map<Space<any>, ReadonlyMap<number, Stood<any>>>()
  stood.set(view.image, known)
  const found = known.get(space)
  if (found) return found
  const poses = new Map<number, Stood<P>>()
  const above = (node: Live | undefined): P => node ? poses.get(node.id)!.pose : space.identity
  // A page has only the state it is in, so where it was drawn before this tick is all there is of the last one.
  for (const node of view.tree.page && view.image !== view.tree.image ? [] : view.tree.lease(view).nodes()) {
    const { place, parent, kind, cells } = node, carried = above(parent)
    const pose = place?.space !== space ? carried
      : place.free ? cells[place.cell] as P : space.compose(carried, cells[place.cell] as P)
    poses.set(node.id, { type: kind.key, pose })
  }
  known.set(space, poses)
  return poses
}

interface Keyed {
  readonly key: string
}

/**
 * One drawing of one surface.
 *
 * `behind` is the node that draws the bottom layer, which is what a crossfade follows. What is drawn over it, a score
 * that never leaves or a toast that comes and goes, neither holds a fade back nor starts one.
 */
interface Drawing {
  readonly frame: Frame
  readonly at: Timing
  readonly size: Size
  behind?: string
  /** The leases this surface holds for the views it draws that declared assets. */
  readonly assets?: Leases | undefined
}

const numbers = (previous: number, now: number, alpha: number) => previous + alpha * (now - previous)

/** The first use of a name in one drawing keeps it, so nothing that is drawn beside it changes it. A later one gets a number. */
function uses() {
  let seen: Map<string, number> | undefined
  return (name: string) => {
    seen ??= new Map()
    const nth = seen.get(name) ?? 0
    seen.set(name, nth + 1)
    return nth === 0 ? name : `${name}+${nth}`
  }
}

/**
 * Ask a view what to draw of one node. A view without a surface of its own is put where the node is. `from` is where the
 * game it is in stands, for a renderer that has no groups to put that game in.
 */
function drawn<H, N, P>(
  { adapter, view, type, id, assets: declared, ...rest }: NodeView<H, N, unknown>, spot: Spot, on: Drawing,
  key: string | undefined, from?: P
): readonly N[] {
  const { frame, at, size, assets } = on, shown = frame.sources.get(spot.source), found = find(shown?.now.game, spot.node)
  if (!shown || !found) return []
  let values: Values | undefined
  if (declared) {
    if (!assets) throw new TypeError(`The view of ${type} declares assets and no surface holds its lease`)
    values = assets.of(`${id}@${nameOf(spot)}`, declared)
    // Nothing to draw with yet. The rest of the surface is unaffected.
    if (values === undefined) return []
  }
  const { now, before, seats } = shown, { alpha } = at, surface = "size" in rest
  const how = adapter.nodes as Adapter<H, N, unknown, P>["nodes"]
  const poseAt = (id: number): P | undefined => {
    if (!how) throw new TypeError("This renderer cannot place nodes. It has no `nodes` in Renderer.define")
    const here = posesOf(now.game!, how.space).get(id)
    const then = before?.now.game && posesOf(before.now.game, how.space).get(id)
    if (!here) return undefined
    // After a correction the same number can name another node.
    const pose = then?.type === here.type ? how.space.lerp(then.pose, here.pose, alpha) : here.pose
    return from === undefined ? pose : how.space.compose(from, pose)
  }
  const mixed = (what: readonly unknown[], mix: (previous: never, now: never, alpha: number) => unknown): unknown => {
    if (what.length === 1) {
      const read = what[0] as (shape: never) => unknown
      const here = find(now.game, spot.node)!, value = here.tree.read(here.live, read)
      const then = find(before?.now.game, spot.node)
      const same = then && then.live.kind.key === type && then.tree !== here.tree
      return same ? mix(then.tree.read(then.live, read) as never, value as never, alpha) : value
    }
    const [match, read] = what as [AnyMatch, (model: unknown) => unknown]
    const other = frame.sources.get(placeOf(match["~arcadekit/Match"]))
    const value = other && read(other.now.model)
    if (value === undefined || value === null) return undefined
    const was = other?.before && read(other.before.now.model)
    return was === undefined || was === null ? value : mix(was as never, value as never, alpha)
  }
  const use = uses()
  const same = (one: NodeView<H, N, unknown>) => {
    // The settings of a renderer belong to the surface, so a view that was made with others can be drawn on it.
    if (one.adapter.draw !== adapter.draw) throw new TypeError(`The view of ${one.type} is made for another renderer`)
  }
  const own = {
    tick: now.tick, seats, alpha, size, confirmed: settledOf(shown, spot.node), poseOf: (node: Ref) => poseAt(node.node),
    lerp: (...what: unknown[]) => mixed(what, numbers as never),
    between: (...what: unknown[]) => mixed(what.slice(0, -1), what.at(-1) as never),
    session(match: AnyMatch, one: NodeView<H, N, unknown>) {
      same(one)
      const source = placeOf(match["~arcadekit/Match"]), root = rootOf(frame, source)
      const stands = surface || !how || how.place ? from : poseAt(spot.node)
      return root ? drawn(one, root, on, use(`${one.id}/${source}`), stands) : []
    },
    ...(values && { assets: values }),
    ...(surface && {
      dropped: at.dropped, backlog: at.backlog, cost: at.cost ?? 0, gpuCost: at.gpuCost,
      nodes(...views: NodeView<H, N, unknown>[]) {
        views.forEach(same)
        const here = find(now.game, spot.node)!
        return placed(here.tree, here.live, views, false).flatMap(({ live, view: one }) =>
          live === here.live ? [] : drawn(one, { source: spot.source, node: live.id }, on, use(`${one.id}/${live.id}`), from))
      }
    })
  }
  const h = Object.create(adapter.draw as object, Object.getOwnPropertyDescriptors(own)) as object
  // Only a view that asks where its node is needs a renderer that knows.
  Object.defineProperty(h, "pose", { get: () => poseAt(spot.node) })
  const made = draw(() => found.tree.read(found.live, shape => view(h as never, shape))) as Content<N>
  const content = (Array.isArray(made) ? made : [made]).filter(one => one !== null && one !== undefined) as N[]
  if (content.length > 0) on.behind ??= nameOf(spot)
  if (key === undefined || content.length === 0) return content
  if (!surface && how?.place) return [how.place(key, poseAt(spot.node)!, content)]
  return content.map(one => ({ ...one, key: `${key}/${(one as N & Keyed).key}` }))
}

/** The element a view with a surface mounts: one canvas, its device, and the host's frame loop. */
const Paint = Mount.make(
  "ArcadeKitPaint",
  { args: { shown: Schema.Unknown, view: Schema.Unknown } },
  (canvas: HTMLCanvasElement, args, changes) =>
    Effect.gen(function*() {
      const registry = yield* Painting
      const view = args.view as SurfaceView<unknown, unknown, unknown> & {
        readonly open: (
          canvas: HTMLCanvasElement, size: Size, host: Scope.Scope
        ) => Effect.Effect<Device<unknown>, unknown, Scope.Scope>
      }
      const name = view.type
      let { frame, spot } = args.shown as Shows
      // The page hands new arguments over in a later task. A frame reads the newest beat itself, below.
      yield* Effect.forkScoped(
        Stream.runForEach(changes, next => Effect.sync(() => { ({ frame, spot } = next.shown as Shows) })),
        { startImmediately: true }
      )
      yield* Effect.scoped(Effect.gen(function*() {
        // A finger that drags on a game must not scroll the page under it, unless the page says otherwise.
        if (getComputedStyle(canvas).touchAction === "auto") canvas.style.touchAction = "none"
        const filled = view.size === "fill" ? yield* registry.fill(canvas) : undefined
        // A device needs a size to start with, and a view that nobody can see has nothing to draw.
        if (filled && !filled.size()) yield* Effect.promise(() => filled.shown)
        const sized = () => filled ? filled.size()! : view.size as Size
        const device = yield* Effect.mapError(view.open(canvas, sized(), registry.host), cause =>
          cause instanceof Unavailable ? cause : new Unavailable({ backend: name, cause }))
        if (filled && !device.resize) {
          return yield* new Unavailable({
            backend: name,
            cause: new Error(
              "This renderer cannot follow the size of its element. Give the view a fixed size, such as [1280, 720]"
            )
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
        // Every lease this surface holds lives in this scope, so closing the surface releases all of them at once.
        const fork = yield* FiberSet.makeRuntime<Asset.Store>()
        const held = leases({
          fork,
          acquire: manifest => Asset.load(manifest),
          failed: cause => registry.fail(
            cause instanceof Asset.LoadError ? cause : new PaintFailed({ node: name, cause })
          )
        })
        // The view that owns the surface acquires before the first draw, so its first frame is never blank.
        if (view.assets) yield* held.hold(`${view.id}@${nameOf(spot)}`, view.assets)
        // What the previous draw of this surface cost, so that a view can feed `Quality.adaptive` a real number.
        let cost = 0
        let settled = frame
        yield* registry.add({
          canvas,
          draw: (at, time, latest) => {
            const started = performance.now()
            // A frame ticks and draws in one go, so the page has not passed the new beat down yet. A node that is gone
            // keeps its last picture until the page drops it.
            if (find(latest.sources.get(spot.source)?.now.game, spot.node)) frame = latest
            else if (frame.sources.get(spot.source)?.now.game?.tree.page) return
            try {
              // Once per beat: a view this surface stopped drawing gives its lease back.
              if (frame !== settled) {
                settled = frame
                held.settle()
              }
              const size = sized()
              const spent = device.gpuCost?.()
              const gpuCost = spent === undefined ? undefined : Math.max(spent, leastCost)
              const on: Drawing = { frame, at: { ...at, cost, gpuCost }, size, assets: held }
              const nodes = drawn(view, spot, on, undefined)
              if (filled) fit(size)
              device.present(nodes, hash(on.behind ?? nameOf(spot)), time)
            } catch (cause) {
              registry.fail(new PaintFailed({ node: name, cause }))
            } finally {
              cost = Math.max(performance.now() - started, leastCost)
            }
          }
        })
        yield* Effect.never
      })).pipe(Effect.catchCause(cause => {
        if (Cause.hasInterruptsOnly(cause)) return Effect.void
        const error = Cause.squash(cause)
        return Effect.sync(() => registry.fail(
          error instanceof Asset.LoadError || error instanceof Unavailable
            ? error
            : new PaintFailed({ node: name, cause: error })
        ))
      }))
      return yield* Effect.never
    })
)

/** What a surface mounts with: the beat, and the node in it. */
type Shows = Pick<typeof Props.Type, "frame" | "spot">

/** What a view may ask for beside the node it draws. */
export interface ViewOptions {
  /**
   * Give the view a surface of its own, of this size in logical units. `"fill"` follows the element instead: the canvas
   * takes the room around it, or the size the page's CSS gives it, and `h.size` is that size now, in CSS pixels. Without
   * a size the view is drawn on the surface of another one, with `h.nodes`.
   */
  readonly size?: PanelSize
  /** Milliseconds to blend what the bottom layer was over what it is now, when another node draws it. */
  readonly crossfadeMs?: number
  /** What the view needs loaded. `h.assets` holds each value by its name, and nothing is drawn before they are there. */
  readonly assets?: Manifest.Entries
}
type Only<O> = { readonly [K in Exclude<keyof O, keyof ViewOptions>]: never }
type Sized = { readonly size: PanelSize }
type Loading<M extends Manifest.Entries> = { readonly assets: M }
/** What a view with these options is given. */
type HelperOf<H, N, P, Shape, O> = (O extends Sized ? SurfaceHelper<H, N, P, Shape> : NodeHelper<H, N, P, Shape>)
  & (O extends Loading<infer M> ? { readonly assets: Asset.Values<M> } : unknown)
type Loads<O> = O extends Loading<infer _> ? Asset.Store : never
type ItemOf<A> = A extends Effect.Effect<infer B, any, any> ? ItemOf<B> : A extends readonly (infer T)[] ? T : A
type Returned<N> = Content<Child<N>> | Effect.Effect<Content<Child<N>>, never, Asked>

/** Say how one class of nodes looks to this renderer. */
export interface Painter<H, N, P> {
  /** A view of one node on the surface of another view, which draws it with `h.nodes`. */
  <const T extends Drawable, const A extends Returned<N>>(
    type: T, view: (h: NodeHelper<H, N, P, Offered<T>>, node: Offered<T>) => A
  ): NodeView<H, N, NeedsOf<ItemOf<A>>>
  /** A view with a surface of its own, or with assets. It runs once per displayed frame, and once more when it is resized. */
  <const T extends Drawable, const O extends ViewOptions, const A extends Returned<N>>(
    type: T, options: O & Only<O>, view: (h: HelperOf<H, N, P, Offered<T>, O>, node: Offered<T>) => A
  ): O extends Sized ? SurfaceView<H, N, Loads<O> | NeedsOf<ItemOf<A>>> & Showing<T>
    : NodeView<H, N, Loads<O> | NeedsOf<ItemOf<A>>>
}

/** How many views there are, which is what each one goes by. */
let made = 0

/** Build the view constructor of one renderer. Only the drawing vocabulary and the device differ between two of them. */
export function painter<H, N, F, P = never>(adapter: Adapter<H, N, F, P>): Painter<H, N, P> {
  type View = NodeView<H, N>["view"]
  return ((type: Drawable, ...given: [view: View] | [options: ViewOptions, view: View]) => {
    const [{ size, crossfadeMs = 0, assets }, view] = given.length === 1 ? [{} as ViewOptions, given[0]] : given
    if (assets && drawing()) {
      throw new TypeError(
        `The view of ${type.key} was made while another view draws, so it would load its assets again on every draw. `
        + "Define it outside of that view"
      )
    }
    if (size && size !== "fill" && (size.length !== 2 || !size.every(n => Number.isSafeInteger(n) && n > 0))) {
      throw new RangeError("Invalid surface size")
    }
    if (!Number.isFinite(crossfadeMs) || crossfadeMs < 0) throw new RangeError("Expected a nonnegative crossfade duration")
    const plain: NodeView<H, N> = {
      type: type.key, id: drawing() ? type.key : String(++made), view, adapter, ...(assets && { assets })
    }
    if (!size) return Object.freeze(plain)
    const control = Html.component({
      name: type.key, model: Schema.Struct({}), props: Props, message: Raised, events: Raised
    }).logic({ init: () => ({}), update: ($, message) => $.emit(message) })
    const sized: Omit<SurfaceView<H, N>, "component"> & { readonly open: unknown } = {
      ...plain, size,
      paint: (frame, spot, at = {}, on = size === "fill" ? [0, 0] : size, assets) =>
        drawn(sized as never, spot, { frame, at: { alpha: 1, dropped: 0, backlog: 0, ...at }, size: on, assets }, undefined),
      open: (canvas: HTMLCanvasElement, first: Size, host: Scope.Scope) => adapter.open(canvas, first, crossfadeMs, host)
    }
    const component = Html.component(control).make({
      view: (h: UiView.WithTags<Raised, typeof Props.Type, Html.Elements>) => {
        const { spot, label } = h.props
        return h.canvas
          .key(`paint/${nameOf(spot)}`)
          .attrs({ "aria-label": label ?? type.key, "data-node": h.props.path, tabindex: "0" })
          .onMount(Paint({ shown: h.props, view: sized })) as unknown as UiView.Content<Raised, never>
      }
    })
    return Object.freeze({ ...sized, kind: type, component })
  }) as never
}
