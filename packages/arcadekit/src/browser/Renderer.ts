import type { Bindings as BindingsOf, ChildState, placement } from "../internal/children.js"
import { isLogic } from "../internal/kernel/contract.js"
import { type Brush, painter } from "../internal/kernel/paint.js"
import { batch } from "./drawing.js"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type * as Input from "../Input.js"
import * as Scene from "../Scene.js"
import { Asset, type Manifest } from "../assets/index.js"

export class Unavailable extends Data.TaggedError("RendererUnavailable")<{
  readonly backend: string
  readonly cause: unknown
}> {
  override get message() { return `Unable to initialize ${this.backend}` }
}

export type Size = readonly [number, number]

export interface Batch<N> {
  readonly id: number
  readonly nodes: readonly N[]
}

export interface Device<N> {
  readonly resize: (size: Size) => void
  /** Visible panels in draw order. Instance ids survive a pause and change on replacement. */
  readonly present: (batches: readonly Batch<N>[], foreground: number, time: number) => void
}

export interface Adapter<H, N, F> {
  readonly draw: H
  readonly open: (canvas: HTMLCanvasElement, size: Size, crossfadeMs: number) =>
    Effect.Effect<Device<N>, F, Scope.Scope>
}

export interface Frame<D extends Scene.Spec> extends Scene.State<D> {
  readonly slots: readonly number[]
  readonly size: Size
  readonly alpha: number
  readonly dropped: number
  readonly backlog: number
  readonly lerp: (read: (model: Scene.Model<D>) => number) => number
}

export type Bindings<D extends Scene.Spec> = Input.Bindings<Scene.InputLayout<D>>
export interface Controls<D extends Scene.Spec, A = Scene.Intent<D>> {
  readonly profiles?: Input.Profiles<Scene.InputLayout<D>, A> |
    ((state: Pick<Scene.State<D>, "model" | "props">) => Input.Profiles<Scene.InputLayout<D>, A>)
}

/** The model is passed separately. All other state belongs to this instance's view helper. */
export type Helper<D extends Scene.Spec, H, Extra = unknown, C = {}> =
  (H extends null ? {} : H) & Omit<Frame<D>, "model" | "children"> & Extra & { readonly children: C & Scene.Children<D> }

export type Content<N> = N | null | readonly (N | null)[]

export interface Panel<D extends Scene.Spec, H, N, Extra = unknown> extends Controls<D> {
  readonly view: (h: Helper<D, H, Extra>, model: Scene.Model<D>) => Content<N>
}

export interface View<D extends Scene.Spec, H, N, Extra = unknown> extends Panel<D, H, N, Extra> {
  readonly size: Size
}

/** A viewport borrows a running instance. Opening it only acquires presentation resources. */
export interface Viewport<D extends Scene.Spec, R, F> extends Controls<D> {
  readonly scene: Scene.Scene<D>
  readonly size: Size
  readonly open: (canvas: HTMLCanvasElement) => Effect.Effect<{
    readonly resize: (size: Size) => void
    readonly draw: (id: number, frame: Frame<D>, time: number) => void
  }, F, R | Scope.Scope>
}

/** A child borrows the device and logical size of its parent. */
export interface Part<D extends Scene.Spec, H, N, R, P> {
  readonly scene: Scene.Scene<D>
  readonly adapter: { readonly draw: H }
  readonly _assets?: { readonly services: R; readonly error: P; readonly node: N }
}

export interface Screen<D extends Scene.Spec, E, R, H, N, F> extends View<D, H, N>, Viewport<D, R, F> {
  readonly adapter: Adapter<H, N, F>
  readonly load?: Effect.Effect<unknown, F, R | Scope.Scope>
  readonly _failure?: E
}

/** The returned order is the paint order. A missing or sleeping child draws nothing. */
export interface Placement<R, P> {
  readonly [placement]: true
  readonly _assets?: { readonly services: R; readonly error: P }
}

type Target<C> = Extract<C, { scene: Scene.Any }>["scene"]["spec"]
type Output<N> = Content<N | Placement<unknown, unknown>>
type Item<A> = A extends readonly (infer T)[] ? T : A
type Needs<T> = T extends Placement<infer R, unknown> ? R : never
type Fails<T> = T extends Placement<unknown, infer P> ? P : never
type Services<A> = Needs<Item<A>>
type Failure<A> = Fails<Item<A>>

type Children<L extends Scene.Any, H, N> = {
  readonly [K in keyof BindingsOf<L>]-?: ChildState & {
    <R, P>(
      child: Part<Target<BindingsOf<L>[K]>, H, N, R, P>,
      controls?: Controls<Target<BindingsOf<L>[K]>,
        Scene.Intent<Target<BindingsOf<L>[K]>> | Scene.Intent<L["spec"]>>
    ): Placement<R, P> | null
  }
}

export interface Stage<S extends Scene.Any, I extends S, E, R, P, H, N, F> extends Controls<I["spec"]> {
  readonly scene: I
  readonly adapter: Adapter<H, N, F>
  readonly size: Size
  readonly crossfadeMs?: number
  readonly tree: true
  readonly _match?: { readonly scene: S; readonly failure: E; readonly services: R; readonly preparation: P }
}

export function checkSize(size: Size) {
  if (size.length !== 2 || !size.every(n => Number.isSafeInteger(n) && n > 0)) throw new RangeError("Invalid surface size")
}

type Sized<L extends Scene.Any, H, N, F, R, P> = L extends Scene.WithChildren
  ? Stage<Scene.Members<L>, L, Scene.Failure<L>, Scene.Requirements<L> | R, Scene.LoadError<L> | P, H, N, F> & View<L["spec"], H, N>
  : Screen<L["spec"], Scene.Failure<L>, Scene.Requirements<L> | R, H, N, F | P | Scene.LoadError<L>>

type Definition<L extends Scene.Any, H, N, Extra, A> = L extends Scene.WithChildren
  ? Controls<L["spec"]> & {
    readonly view: (h: Helper<L["spec"], H, Extra, Children<L, H, N>>, model: Scene.Model<L["spec"]>) => A
    readonly crossfadeMs?: number
  }
  : Panel<L["spec"], H, N, Extra>

type Result<L extends Scene.Any, H, N, R, P, A> = Part<L["spec"], H, N, R | Services<A>, P | Failure<A>>

export interface Make<L extends Scene.Any, H, N, F, Extra = unknown, R = never, P = never> {
  make<A extends Output<N> = never>(
    panel: Definition<L, H, N, Extra, A> & { readonly size: Size } & ([Scene.Runnable<L>] extends [never] ? never : unknown)
  ): Sized<L, H, N, F, R | Services<A>, P | Failure<A>> & Result<L, H, N, R, P, A>
  make<A extends Output<N> = never>(
    panel: Definition<L, H, N, Extra, A>
  ): Result<L, H, N, R, P, A>
}

export interface Builder<H, N, F> {
  /** A scene of the kernel tree, drawn with this renderer inside the same tree as the HTML views. */
  scene<S extends Scene.Shape, U, B, R>(logic: Scene.Logic<S, U, B, R>): Brush<S, U, B, R, H, N>
  scene<L extends Scene.Any>(definition: L): Make<L, H, N, F> & {
    withAssets<const A extends Manifest.Entries>(assets: A):
      Make<L, H, N, F, { readonly assets: Asset.Values<A> }, Asset.Store, Asset.LoadError>
  }
}

/** Supply the drawing vocabulary and a scoped surface. The host owns the only frame loop. */
export function define<H, N, F>(adapter: Adapter<H, N, F>): Builder<H, N, F> {
  const paint = painter<H, N, F>(adapter)
  function scene<L extends Scene.Any>(scene: L) {
    // A kernel logic is a different kind of value from a `Scene.define` scene, so one builder can serve both.
    if (isLogic(scene)) return paint(scene as never)
    function build(load?: Effect.Effect<unknown, Asset.LoadError, Asset.Store | Scope.Scope>) {
      function make(panel: Panel<L["spec"], H, N> & { size?: Size; crossfadeMs?: number }) {
        const { size, crossfadeMs = 0 } = panel
        if (size) checkSize(size)
        if (!Number.isFinite(crossfadeMs) || crossfadeMs < 0) throw new RangeError("Expected a nonnegative crossfade duration")
        const part = { ...panel, scene, adapter, ...(load && { load }) }
        if (Scene.hasChildren(scene)) return { ...part, tree: true }
        if (!size) return part
        return {
          ...part,
          open: (canvas: HTMLCanvasElement) => Effect.gen(function*() {
            const device = yield* adapter.open(canvas, size, 0)
            const assets = load ? yield* load : undefined
            return {
              resize: device.resize,
              draw: (id: number, frame: Frame<L["spec"]>, time: number) =>
                device.present([batch(id, panel, adapter.draw, frame, assets)], id, time)
            }
          })
        }
      }
      return { make }
    }
    return { ...build(), withAssets: (assets: Manifest.Entries) => build(Asset.load(assets)) }
  }
  return { scene } as unknown as Builder<H, N, F>
}

export interface Resolution {
  readonly pixelRatio?: number
  /** Multiplies the physical pixel ratio without changing logical coordinates. */
  readonly resolution?: () => number
}
export function pixelRatio(settings: Resolution) {
  const base = settings.pixelRatio ?? 1
  const ratio = base * (settings.resolution?.() ?? 1)
  if (!(base > 0 && ratio > 0 && Number.isFinite(ratio))) throw new RangeError("Invalid pixel ratio")
  return ratio
}
