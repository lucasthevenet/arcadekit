/**
 * Renderer views over the tree: a canvas, WebGL or WebGPU scene drawn inside the same tree as the HTML ones.
 *
 * A painted scene is a `Sight` like any other, so the commit asks it which view draws each slot and which local
 * children it places. The host then asks it for nodes on every animation frame, with the alpha between the previous
 * commit and this one, and hands them to the adapter's device. The drawing itself is the adapter's: this module adds
 * the tree, the seats, the reads and the interpolation, and nothing else.
 */
import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import { Mount, type View } from "effect/ui"
import { Html } from "effect/ui/html"
import * as FiberSet from "effect/FiberSet"
import type { Values as InputValues } from "../../input/actions.js"
import type { Adapter, Content, PanelSize, Size } from "../../browser/Renderer.js"
import { fill } from "../canvas.js"
import { Unavailable } from "../errors.js"
import { Asset, type Manifest } from "../../assets/index.js"
import { leases, type Leases, type Values } from "./leases.js"
import { compiledOf, membersOf, recordOf } from "./contract.js"
import type {
  AnyContract, Blending, Logic, LogicIn, Placement as Put, Provides, Reading, SelectedNames, Shape, ShapeOfLogic
} from "./contract.js"
import { hash } from "./records.js"
import type { Child, Link, Measured, Model, OtherState, Placement, Reads, Seen, Sight } from "./records.js"
import { draw } from "./sights.js"
import { otherState, raisable, reading, Sent } from "./screen.js"
import type { AlreadySelected, Seat, Screen, Snapshot } from "./screen.js"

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
  readonly scene: string
  readonly cause: unknown
}> {
  override get message() { return `${this.scene} failed while drawing` }
}

/** Why a host stops drawing. Only `PaintFailed` is a bug in the game. */
export type Failure = PaintFailed | Asset.LoadError | Unavailable

/** What an adapter's surface does with the nodes a painted scene produced. */
interface Device {
  /** `behind` names the scene that draws the bottom layer; a change in it is what starts a crossfade. */
  readonly present: (nodes: readonly unknown[], id: number, behind: number, time: number) => void
  readonly resize?: (size: Size, ratio: number) => void
  readonly gpuCost?: () => number | undefined
}

/**
 * One drawing of one surface.
 *
 * `behind` is the scene that draws the bottom layer, which is what a crossfade follows: a surface outlives the scene
 * on it only when one panel owns the surface and draws the scenes inside it. What is drawn over that scene, a score
 * that never leaves or a toast that comes and goes, neither holds a fade back nor starts one.
 */
interface Drawing {
  readonly surface: Snapshot
  behind?: string
  /** The leases this surface holds for the panels it draws that declared a manifest. */
  readonly assets?: Leases
}

/** One mounted scene. A replacement at the same path is another one, so nothing native outlives its scene. */
const identity = (snapshot: Snapshot) => `${snapshot.path}#${snapshot.mounted}`

/** Tickets handed to the panels that declare a manifest, so each one's leases are its own. */
let panels = 0

/** One mounted surface of the tree. */
export interface Surface {
  readonly path: string
  readonly canvas: HTMLCanvasElement
  /** Paint this node as `latest` has it, which is the commit the host's newest tick made. */
  readonly draw: (at: Timing, time: number, latest: ReadonlyMap<string, Snapshot>) => void
}

/**
 * The surfaces of one host. A painted scene registers itself here when its canvas is mounted, and the host draws
 * every registered surface once per animation frame.
 */
export class Painting extends Context.Service<Painting, {
  readonly add: (surface: Surface) => Effect.Effect<void, never, Scope.Scope>
  readonly fail: (error: Failure) => void
  /** Closes after every surface of this host. An adapter keeps what its surfaces share in it. */
  readonly host: Scope.Scope
  /** Follow the canvas of a panel that fills its element at a node, for as long as the scope lives. */
  readonly fill: (
    canvas: HTMLCanvasElement, path: string, panel: Sight["place"]
  ) => Effect.Effect<Pick<ReturnType<typeof fill>, "size" | "shown">, never, Scope.Scope>
}>()("arcadekit/kernel/Painting") {}

/**
 * Open a registry for one host. `draw` paints every mounted surface in mount order. `resized` hears that a panel that
 * fills its element has another size, before it is drawn at that size.
 */
export function painting(resized: () => void, host: Scope.Scope) {
  const surfaces = new Set<Surface>()
  const filled = new Set<ReturnType<typeof fill> & { readonly path: string; readonly panel: Sight["place"] }>()
  let failure: Failure | undefined
  let newest: Parameters<Surface["draw"]> | undefined
  const service = Painting.of({
    fail: error => { failure ??= error },
    host,
    fill: (canvas, path, panel) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const follow = fill(canvas, () => {
            resized()
            // The page is about to show this canvas at its new size, so draw the newest frame again at that size.
            for (const surface of surfaces) if (newest && surface.canvas === canvas) surface.draw(...newest)
          })
          const one = { ...follow, path, panel }
          filled.add(one)
          return one
        }),
        one => Effect.sync(() => {
          filled.delete(one)
          one.stop()
        })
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
    /** The size of the element a panel fills at a node, for the commit that asks its view what it places. */
    measured: (path: string, panel: Sight["place"]) =>
      [...filled].find(it => it.path === path && it.panel === panel)?.size(),
    draw(...frame: Parameters<Surface["draw"]>) {
      newest = frame
      for (const surface of surfaces) surface.draw(...frame)
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The view helper
// ---------------------------------------------------------------------------------------------------------------------

const Drew = Symbol.for("arcadekit/kernel/Drawn")

/** A child a renderer view drew. The painter puts that child's own nodes in its place. */
export interface Drawn<out R> {
  readonly "~arcadekit/Drawn": (_: never) => R
}

interface Mark {
  readonly [Drew]: { readonly panel: AnyPanel; readonly snapshot: Snapshot }
}

/** Every renderer's node carries a key that is unique among its siblings. */
interface Keyed {
  readonly key: string
}

const isMark = (value: unknown): value is Mark =>
  typeof value === "object" && value !== null && Drew in value

/** Draw a child the logic selected, with the same renderer as its parent. `each` draws every member of a collection. */
type Draw<E, H, N> = [Extract<E, readonly unknown[]>] extends [never]
  ? <R>(panel: Panel<LogicIn<E>, R, H, N>) => Drawn<R> | null
  : {
    <R>(
      panel: Panel<LogicIn<E>, R, H, N>, options: { readonly key: ShapeOfLogic<LogicIn<E>>["key"] }
    ): Drawn<R> | null
    readonly each: <R>(panel: Panel<LogicIn<E>, R, H, N>) => readonly Drawn<R>[]
  }

/** What a renderer view is given: the adapter's vocabulary, this scene's state, the reads, seats and children. */
export type Helper<S extends Shape, U, B, H, N, Also = readonly []> =
  & H
  & Reading<S, U, Also>
  & Blending<S, U, Also>
  & {
    readonly key: S["key"]
    readonly props: S["props"]
    /** The commit being drawn. */
    readonly tick: number
    /**
     * The logical size of the surface this view draws on: this panel's own `size`, or that of the panel it is drawn
     * inside. For a panel that fills its element it is the size of that element now, in CSS pixels, which can have a
     * fraction. It is `[0, 0]` for a panel with no size that no surface draws, and while the commit asks a panel that
     * fills its element what it places before a page shows it, as in `Story.run`.
     */
    readonly size: Size
    /** Where the display is between the previous commit and this one. */
    readonly alpha: number
    readonly dropped: number
    readonly backlog: number
    /**
     * Milliseconds of processor time the previous draw of this surface took. Time on the graphics card is not in it.
     * Feed the larger of it and `h.gpuCost` to `Quality.adaptive` to scale the resolution. It is zero before the first
     * draw and whenever the view runs without drawing, and the controller skips a zero.
     */
    readonly cost: number
    /**
     * Milliseconds the graphics card needed for a recent draw of this surface. The number arrives some frames after
     * that draw, and stays until a newer one does. Not every draw is timed.
     *
     * It is undefined where the time cannot be measured, as on Canvas 2D, before the first number arrives, and whenever
     * the view runs without drawing. Feed `Math.max(h.cost, h.gpuCost ?? 0)` to `Quality.adaptive`, and the slower of
     * the processor and the graphics card sets the resolution.
     */
    readonly gpuCost: number | undefined
    /** The stations of this machine and the roster member each one plays. */
    readonly seats: readonly Seat[]
    /** What the axes and buttons of this scene's `input` read, after routing. */
    readonly input: InputValues<S["input"]>
    /** Children selected by logic, by name. */
    readonly children: { readonly [K in keyof B]-?: Draw<B[K], H, N> }
    /** How each session child stands with its room. A child that is not a session has no link. */
    readonly links: { readonly [K in keyof B]-?: Link | undefined }
    /** Add a local child here, drawn with the same renderer. */
    readonly place: <C extends Shape, U2, B2, R2>(
      panel:
        & Panel<Logic<C & { readonly tier: "local" }, U2, B2, unknown>, R2, H, N>
        & (C["name"] extends SelectedNames<B> ? AlreadySelected<C["name"]> : unknown),
      ...options: {} extends Put<C> ? [options?: Put<C>] : [options: Put<C>]
    ) => Drawn<R2> | null
  }
  & ([S["world"]] extends [undefined] ? unknown : { readonly world: S["world"] })
  /** What the entity of this scene holds. Read what moves through `h.lerp`, which is given it beside the model. */
  & ([S["parts"]] extends [undefined] ? unknown : { readonly parts: S["parts"] })

// ---------------------------------------------------------------------------------------------------------------------
// Panels and painted screens
// ---------------------------------------------------------------------------------------------------------------------

/** A scene drawn with one renderer. Without a `size` it can only be drawn inside another panel of the same renderer. */
export interface Panel<out L, out R, H, N> extends Sight {
  readonly logic: L
  /** The adapter's drawing vocabulary. A child must use its parent's. */
  readonly draw: H
  /** The nodes this panel contributes, with its children already in place. */
  readonly paint: (snapshot: Snapshot, at: Timing, size: Size, on: Drawing) => readonly N[]
  /** What `withAssets` declared, with a ticket unique to this panel so two panels of one node hold separate leases. */
  readonly assets?: { readonly manifest: Manifest.Entries; readonly ticket: number }
  readonly "~arcadekit/Requirements"?: (_: never) => R
}

export type AnyPanel = Panel<unknown, unknown, unknown, unknown>

/** A panel with a surface of its own: an element the host mounts, and a device that presents its nodes. */
export interface Painted<out L, out R, H, N> extends Panel<L, R, H, N>, Screen<L, R, Html.Elements> {
  readonly size: PanelSize
}

const pathOf = (parent: string, child: Child) =>
  `${parent}/${child.scene.name}${child.key === undefined ? "" : `:${child.key}`}`

const childOf = (panel: AnyPanel, options: { readonly key?: unknown; readonly props?: Model } = {}): Child => ({
  scene: panel.scene,
  view: panel as unknown as Sight,
  ...(options.key !== undefined && { key: String(options.key) }),
  ...(options.props !== undefined && { props: options.props })
})

/** A chainable nothing. The placement pass needs a view's `h.place` calls and none of its nodes. */
const nothing: unknown = new Proxy(function sink() { return nothing }, {
  get: (_target, key) => key === Symbol.toPrimitive ? () => "" : nothing,
  apply: () => nothing
})

/** A view addresses a scene by its contract; the tree knows it by name. */
const byName = <A>(read: (scene: string, key?: string) => A) =>
  (scene: { readonly name: string }, key?: unknown) =>
    read(scene.name, key === undefined ? undefined : String(key))

/** A model as a tick showed it, and as the tick before did when it was there then. */
interface Pair {
  readonly model: unknown
  readonly previous?: unknown
  readonly parts?: unknown
  readonly previousParts?: unknown
}

type Read = (model: unknown, parts?: unknown) => unknown
type Mix = (previous: unknown, now: unknown, alpha: number) => unknown
const numbers = (previous: number, now: number, alpha: number) => previous + alpha * (now - previous)

/**
 * `between` and `lerp` over one set of reads. Each is given the read alone for the model of the view's own scene, else
 * the scene first and the key of a member between the two. A view calls them for every number it draws, so they share
 * a function of fixed arguments.
 */
function blending(alpha: number, { get, was }: Reads, own?: Pair) {
  // Nothing is blended from a tick that had no value. For `lerp` that is also `null`, which no number stands for.
  const blend = (read: Read, mix: Mix, [scene, key]: readonly unknown[], none?: null) => {
    const name = (scene as { readonly name: string } | undefined)?.name
    const at = key === undefined ? undefined : String(key)
    const now = name === undefined ? own?.model : get(name, at)
    if (now === undefined) return undefined
    const previous = name === undefined ? own?.previous : was?.(name, at)
    if (name !== undefined) return mix(read(previous === undefined || previous === none ? now : previous), read(now), alpha)
    const before = previous === undefined || previous === none ? read(now, own?.parts) : read(previous, own?.previousParts)
    return mix(before, read(now, own?.parts), alpha)
  }
  return {
    between: (...given: unknown[]) => {
      const mix = given.pop() as Mix, read = given.pop() as Read
      return blend(read, mix, given)
    },
    lerp: (...given: unknown[]) => {
      const read = given.pop() as Read
      return blend(read, numbers as Mix, given, null)
    }
  }
}

/** What a view reads of its own model and of other scenes, in both states of a session, drawn `alpha` into the tick. */
function readable(at: Reads & Pair & OtherState, alpha: number) {
  const { predicted, confirmed } = otherState(at)
  return {
    get: byName(at.get), all: membersOf(at.all), ...blending(alpha, at, at),
    ...(at.predicted && { predicted: { ...predicted, ...blending(alpha, at.predicted) } }),
    ...(at.confirmed && { confirmed: { ...confirmed, ...blending(alpha, at.confirmed, at.confirmed) } })
  }
}

/**
 * One list of drawn things, with every child's nodes already spliced in. A renderer wants keys that are unique in one
 * list, so a child's keys carry its identity: two players drawn by the same panel never collide.
 */
function flatten<N>(
  content: Content<N | Mark>, at: Timing, size: Size, self: Snapshot, on: Drawing
): readonly N[] {
  const items = content === null ? [] : Array.isArray(content) ? content : [content as N | Mark]
  const nodes: N[] = []
  const drawn = new Map<string, number>()
  const own = self === on.surface ? undefined : identity(self)
  for (const item of items) {
    if (item === null) continue
    if (!isMark(item)) {
      on.behind ??= own ?? identity(self)
      nodes.push(own === undefined ? item as N : { ...item as N & Keyed, key: `${own}/${(item as N & Keyed).key}` })
      continue
    }
    const { panel, snapshot } = item[Drew]
    const child = (panel as Panel<unknown, unknown, unknown, N>).paint(snapshot, at, size, on)
    // A second view of the same child, such as its dot on a map, needs keys of its own.
    const nth = drawn.get(identity(snapshot)) ?? 0
    drawn.set(identity(snapshot), nth + 1)
    nodes.push(...nth === 0 ? child : child.map(node => ({ ...node, key: `${nth}+${(node as N & Keyed).key}` })))
  }
  return nodes
}

/** The element a painted scene mounts: one canvas, its device, and the host's frame loop. */
const Paint = Mount.make(
  "ArcadeKitPaint",
  { args: { snapshot: Schema.Unknown, panel: Schema.Unknown } },
  (canvas: HTMLCanvasElement, args, changes) =>
    Effect.gen(function*() {
      const registry = yield* Painting
      const panel = args.panel as Painted<unknown, unknown, unknown, unknown> & {
        readonly open: (
          canvas: HTMLCanvasElement, size: Size, host: Scope.Scope
        ) => Effect.Effect<Device, unknown, Scope.Scope>
      }
      const name = panel.scene.name
      let snapshot = args.snapshot as Snapshot
      // The page hands new arguments over in a later task. A frame reads the newest commit itself, below.
      yield* Effect.forkScoped(
        Stream.runForEach(changes, next => Effect.sync(() => { snapshot = next.snapshot as Snapshot })),
        { startImmediately: true }
      )
      yield* Effect.scoped(Effect.gen(function*() {
        // A finger that drags on a game must not scroll the page under it, unless the page says otherwise.
        if (getComputedStyle(canvas).touchAction === "auto") canvas.style.touchAction = "none"
        const filled = panel.size === "fill" ? yield* registry.fill(canvas, snapshot.path, panel.place) : undefined
        // A device needs a size to start with, and a panel that nobody can see has nothing to draw.
        if (filled && !filled.size()) yield* Effect.promise(() => filled.shown)
        const sized = () => filled ? filled.size()! : panel.size as Size
        const device = yield* Effect.mapError(panel.open(canvas, sized(), registry.host), cause =>
          cause instanceof Unavailable ? cause : new Unavailable({ backend: name, cause }))
        if (filled && !device.resize) {
          return yield* new Unavailable({
            backend: name,
            cause: new Error(
              "This renderer cannot follow the size of its element. Give the panel a fixed size, such as [1280, 720]"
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
            cause instanceof Asset.LoadError ? cause : new PaintFailed({ scene: name, cause })
          )
        })
        // The panel that owns the surface acquires before the first draw, so its first frame is never blank.
        if (panel.assets) yield* held.hold(`${panel.assets.ticket}@${identity(snapshot)}`, panel.assets.manifest)
        // What the previous draw of this surface cost, so that a view can feed `Quality.adaptive` a real number.
        let cost = 0
        let settled = snapshot.tick
        yield* registry.add({
          path: snapshot.path,
          canvas,
          draw: (at, time, latest) => {
            const started = performance.now()
            // A frame ticks and draws in one go, so the page has not passed the new commit down yet. A node that was
            // removed, or replaced by another mount at its path, keeps its last picture until the page drops it.
            const now = latest.get(snapshot.path)
            if (now?.mounted === snapshot.mounted) snapshot = now
            try {
              // Once per commit: a panel this surface stopped drawing gives its lease back.
              if (snapshot.tick !== settled) {
                settled = snapshot.tick
                held.settle()
              }
              const on: Drawing = { surface: snapshot, assets: held }
              const size = sized()
              const spent = device.gpuCost?.()
              const gpuCost = spent === undefined ? undefined : Math.max(spent, leastCost)
              const nodes = panel.paint(snapshot, { ...at, cost, gpuCost }, size, on)
              if (filled) fit(size)
              device.present(nodes, snapshot.mounted, hash(on.behind ?? identity(snapshot)), time)
            } catch (cause) {
              registry.fail(new PaintFailed({ scene: name, cause }))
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
            : new PaintFailed({ scene: name, cause: error })
        ))
      }))
      return yield* Effect.never
    })
)

type Tagged = { readonly _tag: string }
type Needs<T> = T extends Drawn<infer R> ? R : never
type Item<A> = A extends readonly (infer T)[] ? T : A
type Services<A> = Needs<Item<A>>

/**
 * The one way to give a kernel scene a renderer view.
 *
 * `X` is what `withAssets` adds to the view's helper, and `W` what it adds to the view's requirements. A view's
 * needs are the panel's, never the logic's: the scene a host selects is the same one with or without a manifest.
 */
export interface Make<S extends Shape, U, B, R, H, N, X, W> {
  make<A extends Content<N | Drawn<unknown>>, const Also extends readonly AnyContract[] = readonly []>(options: {
    /** Scenes this view reads that its logic does not, such as this machine's camera. Each may be missing. */
    readonly uses?: Also
    /**
     * A surface of its own, in logical units. Without it this panel is only drawn inside another of this renderer.
     *
     * `"fill"` follows the element instead: the canvas takes the room around it, or the size the page's CSS gives it,
     * and `h.size` is that size now, in CSS pixels.
     */
    readonly size?: PanelSize
    /** Milliseconds to blend the outgoing scene over the incoming one when this surface's scene is replaced. */
    readonly crossfadeMs?: number
    /**
     * What this panel shows. It runs once per displayed frame to draw, and once per commit **without drawing**, to
     * learn which children it places. Then `h.cost` is 0, `h.gpuCost` is undefined and `h.alpha` is 1, and what it
     * returns is thrown away. So keep it free of side effects: whatever has to happen once per frame, such as moving a
     * film on or using up a camera cut, belongs in a callback that draws, like the one of `h.paint` on a canvas,
     * `h.frame` in vgpu or `beforeRender`.
     * A panel that fills its element is drawn a second time in a frame that resizes it.
     */
    readonly view: (h: Helper<S, U, B, H, N, Also> & X, model: S["model"]) => A
  }): Painted<Logic<S, U, B, R>, R | W | Exclude<Services<A>, Provides<S, B>>, H, N>
}

/** What `Canvas.scene(logic)` and its kind return. */
export interface Brush<S extends Shape, U, B, R, H, N> extends Make<S, U, B, R, H, N, unknown, never> {
  /**
   * Name the assets every draw of this panel needs. `h.assets` then holds each loaded value under its own name, and
   * the surface that draws this panel holds the lease: a panel with a `size` acquires its manifest in its own
   * surface's scope before the first draw, and one without a size is acquired by the surface that draws it, the
   * first time it does, and draws nothing until the values are in hand.
   *
   * **The placement pass has no assets.** The commit asks a view which children it places before anything is loaded,
   * so `h.assets` holds no values there and a view must not decide its children from them. Read the model, the
   * props, the tick or an action for that instead.
   */
  withAssets<const M extends Manifest.Entries>(
    manifest: M
  ): Make<S, U, B, R, H, N, { readonly assets: Asset.Values<M> }, Asset.Store>
}

/**
 * Build a scene constructor for one renderer over the tree. Every adapter shares this code; only the drawing
 * vocabulary and the device differ.
 */
export function painter<H, N, F>(adapter: Adapter<H, N, F>) {
  return <S extends Shape, U, B, R>(logic: Logic<S, U, B, R>): Brush<S, U, B, R, H, N> => {
    const record = recordOf(logic)
    const compiled = compiledOf(logic.contract)
    if (!record || !compiled) throw new TypeError("Expected the logic of a Scene.simulation or Scene.local")

    /** `ticket` is unique to each panel, so two panels drawing one node hold their own lease. */
    const build = (manifest?: Manifest.Entries, ticket = 0) => ({
      make<A extends Content<N | Drawn<unknown>>, const Also extends readonly AnyContract[] = readonly []>(options: {
        readonly uses?: Also
        readonly size?: PanelSize
        readonly crossfadeMs?: number
        readonly view: (h: Helper<S, U, B, H, N, Also>, model: S["model"]) => A
      }): Painted<Logic<S, U, B, R>, R | Exclude<Services<A>, Provides<S, B>>, H, N> {
        const { size, crossfadeMs = 0 } = options
        if (size && size !== "fill" && (size.length !== 2 || !size.every(n => Number.isSafeInteger(n) && n > 0))) {
          throw new RangeError("Invalid surface size")
        }
        if (!Number.isFinite(crossfadeMs) || crossfadeMs < 0) {
          throw new RangeError("Expected a nonnegative crossfade duration")
        }

        /** The surface this panel opens at a node, when it opens one. */
        const surfaceAt = (measured: Measured) => size === "fill" ? measured(place) : size

        /** What the commit asks: the view of each slot, and the local children this view adds. */
        const place = (at: Seen): Placement => {
          const drawn = new Map<string, Sight>()
          const placed: Child[] = []
          const children = new Proxy({}, {
            get: (_target, name) => {
              const ask = (panel: AnyPanel, given?: { readonly key?: unknown }) => {
                if (typeof name === "string" && panel?.scene) draw(drawn, name, given?.key, panel as unknown as Sight)
                return nothing
              }
              return Object.assign(ask, { each: ask })
            }
          })
          const helper = {
            key: compiled.keyOf(at.key), props: at.props, seats: at.seats,
            ...readable(at, 1),
            tick: at.tick, world: at.world, parts: at.parts, size: surfaceAt(at.measured) ?? at.surface ?? [0, 0],
            // No display has drawn this commit yet, so it is all of the way to the model the commit settled on.
            alpha: 1, dropped: 0, backlog: 0, cost: 0,
            // Left out, it would read as the `nothing` below, which is neither a number nor undefined.
            gpuCost: undefined,
            input: reading(compiled.ids, at.input), children, links: Object.fromEntries(at.links),
            place: (panel: AnyPanel, given?: { readonly key?: unknown; readonly props?: Model }) => {
              placed.push(childOf(panel, given))
              return nothing
            }
          }
          options.view(
            new Proxy(helper, { get: (target, key) => key in target ? target[key as never] : nothing }) as never,
            at.model as S["model"]
          )
          return { drawn, placed }
        }

        const paint = (snapshot: Snapshot, at: Timing, surface: Size, on: Drawing): readonly N[] => {
          let values: Values | undefined
          if (manifest !== undefined) {
            if (!on.assets) throw new TypeError(`${record.name} declares assets and no surface holds its lease`)
            values = on.assets.of(`${ticket}@${identity(snapshot)}`, manifest)
            // Nothing to draw with yet. The siblings this surface draws are unaffected.
            if (values === undefined) return []
          }
          const children = new Proxy({}, {
            get: (_target, name) => {
              const found = typeof name === "string" ? snapshot.children.get(name) ?? [] : []
              return Object.assign((panel: AnyPanel, given?: { readonly key?: unknown }) => {
                const one = given?.key === undefined ? found[0] : found.find(it => it.key === String(given.key))
                return one === undefined ? null : marked(panel, one)
              }, { each: (panel: AnyPanel) => found.map(one => marked(panel, one)) })
            }
          })
          const marked = (panel: AnyPanel, one: Snapshot): Mark => {
            if (panel.draw !== adapter.draw) throw new TypeError("A child must use its parent's renderer")
            return { [Drew]: { panel, snapshot: one } }
          }
          const helper = Object.assign(Object.create(adapter.draw as object) as Record<string, unknown>, {
            key: compiled.keyOf(snapshot.key),
            props: snapshot.props,
            tick: snapshot.tick,
            size: surface,
            alpha: at.alpha,
            dropped: at.dropped,
            backlog: at.backlog,
            cost: at.cost ?? 0,
            gpuCost: at.gpuCost,
            seats: snapshot.seats,
            world: snapshot.world,
            parts: snapshot.parts,
            input: reading(compiled.ids, action => snapshot.input[action]),
            ...readable(snapshot, at.alpha),
            children,
            links: Object.fromEntries(snapshot.links),
            ...(values !== undefined && { assets: values }),
            place: (panel: AnyPanel, given?: { readonly key?: unknown; readonly props?: Model }) => {
              const one = snapshot.placed.get(pathOf(snapshot.path, childOf(panel, given)))
              return one === undefined ? null : marked(panel, one)
            }
          })
          return flatten<N>(
            options.view(helper as never, snapshot.model as S["model"]) as Content<N | Mark>, at, surface, snapshot, on
          )
        }

        const panel = {
          logic,
          scene: record,
          draw: adapter.draw,
          place,
          paint,
          ...(manifest !== undefined && { assets: { manifest, ticket } }),
          ...(size && {
            size,
            surface: surfaceAt,
            open: (canvas: HTMLCanvasElement, first = size as Size, host: Scope.Scope) =>
              Effect.map(adapter.open(canvas, first, crossfadeMs, host), device => ({
                present: (nodes: readonly N[], id: number, behind: number, time: number) =>
                  device.present(nodes.length === 0 ? [] : [{ id, nodes }], behind, time),
                ...(device.resize && { resize: device.resize.bind(device) }),
                ...(device.gpuCost && { gpuCost: device.gpuCost.bind(device) })
              }))
          })
        } as unknown as Painted<Logic<S, U, B, R>, R, H, N>

        if (!size) return panel

        // A painted root is also a `Screen`: an HTML view can draw it with `h.children`, and a host can mount it.
        const schema = Schema.Union([...raisable(compiled), Sent as unknown as Schema.Codec<Tagged>])
        const control = Html.component({
          name: record.name,
          model: Schema.Struct({}),
          props: Schema.declare<Snapshot>((value): value is Snapshot =>
            typeof value === "object" && value !== null && "placed" in value),
          message: schema,
          events: Sent
        }).logic({
          init: () => ({}),
          update: ($, message) => $.emit(
            Schema.is(Sent)(message) ? message : { _tag: "@arcadekit/scene" as const, path: $.props.path, message }
          )
        })
        const component = Html.component(control).make({
          view: (h: View.WithTags<Tagged, Snapshot, Html.Elements>) =>
            h.canvas
              .key(`paint/${h.props.path}`)
              .attrs({ "aria-label": h.props.label ?? record.name, "data-scene": h.props.path, tabindex: "0" })
              .onMount(Paint({ snapshot: h.props, panel })) as unknown as View.Content<Tagged, never>
        })
        return { ...panel, component } as unknown as
          Painted<Logic<S, U, B, R>, R | Exclude<Services<A>, Provides<S, B>>, H, N>
      }
    })

    return {
      ...build(),
      withAssets: (manifest: Manifest.Entries) => build(manifest, ++panels)
    } as unknown as Brush<S, U, B, R, H, N>
  }
}
