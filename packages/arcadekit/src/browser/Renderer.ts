import { batch } from "./drawing.js"
import { Composition } from "../Composition.js"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as Simulation from "../Simulation.js"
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
  readonly size: Size
  readonly alpha: number
  readonly dropped: number
  readonly backlog: number
  readonly lerp: (read: (model: Scene.Model<D>) => number) => number
}

export type Bindings<D extends Scene.Spec> = Input.Bindings<Scene.InputLayout<D>>
export type Controls<D extends Scene.Spec> = Input.Profile<Scene.InputLayout<D>, Scene.Intent<D>>

export interface Panel<D extends Scene.Spec, H, N, Extra = unknown> extends Controls<D> {
  readonly view: (h: H, frame: Frame<D> & Extra) => N | readonly N[]
}

export interface View<D extends Scene.Spec, H, N, Extra = unknown> extends Panel<D, H, N, Extra> {
  readonly size: Size
}

/** A viewport borrows a running instance. Opening it only acquires presentation resources. */
export interface Viewport<D extends Scene.Spec, R, F> extends Controls<D> {
  readonly game: { readonly scene: Scene.Scene<D> }
  readonly size: Size
  readonly open: (canvas: HTMLCanvasElement) => Effect.Effect<{
    readonly resize: (size: Size) => void
    readonly draw: (id: number, frame: Frame<D>, time: number) => void
  }, F, R | Scope.Scope>
}

export interface Screen<D extends Scene.Spec, E, R, H, N, F> extends View<D, H, N>, Viewport<D, R, F> {
  readonly game: Simulation.Simulation<D, E, R>
  readonly adapter: Adapter<H, N, F>
  readonly load?: Effect.Effect<unknown, F, R | Scope.Scope>
}

export type ScenePanel<D extends Scene.Spec, S extends Scene.Any, H, N, Extra = unknown> =
  Pick<Panel<D, H, N, Extra>, "view"> & Input.Profile<Scene.InputLayout<D>,
    Scene.Intent<D> | Scene.Intent<Extract<S, Scene.Tree>["spec"]>> & {
    readonly onTransition?: Readonly<Record<string, Scene.Transition<S>>> | readonly Input.Trigger<Scene.Transition<S>>[]
  }

export type Sources<S extends Scene.Any> = Partial<Record<S["spec"]["name"], Manifest.Entries>>
type Registered<S extends Scene.Any, A> = A & Record<Exclude<keyof A, S["spec"]["name"]>, never>
type ViewAssets<A, K extends PropertyKey> = A extends Record<K, infer Entries extends Manifest.Entries>
  ? { readonly assets: Asset.Values<Entries> }
  : unknown

export interface Layout<S extends Scene.Any, H, N, A extends Sources<S> = {}> {
  readonly size: Size
  readonly crossfadeMs?: number
  readonly views: { readonly [T in S as T["spec"]["name"]]: ScenePanel<T["spec"], S, H, N, ViewAssets<A, T["spec"]["name"]>> }
}

export interface Stage<S extends Scene.Any, I extends S, E, R, P, H, N, F> extends Layout<S, H, N> {
  readonly game: Composition<S, I, E, R, P>
  readonly adapter: Adapter<H, N, F>
  readonly bind?: () => {
    readonly game: Composition<S, I, E, R, P>
    readonly assets: ReadonlyMap<number, unknown>
  }
}

export function checkSize(size: Size) {
  if (size.length !== 2 || !size.every(n => Number.isSafeInteger(n) && n > 0)) throw new RangeError("Invalid surface size")
}

function validate<S extends Scene.Any, H, N>(scenes: readonly S[], layout: Layout<S, H, N>) {
  checkSize(layout.size)
  const duration = layout.crossfadeMs ?? 0
  if (!Number.isFinite(duration) || duration < 0) throw new RangeError("Expected a nonnegative crossfade duration")
  for (const scene of scenes) {
    if (!Object.hasOwn(layout.views, scene.spec.name)) throw new TypeError(`Missing view for ${scene.spec.name}`)
    const panel = layout.views[scene.spec.name as keyof typeof layout.views] as ScenePanel<S["spec"], S, H, N>
    for (const code of Array.isArray(panel.onTransition) ? [] : Object.keys(panel.onTransition ?? {})) {
      if (Object.hasOwn(panel.onPress ?? {}, code)) throw new TypeError(`Conflicting key binding ${code}`)
    }
  }
}

export interface Single<D extends Scene.Spec, E, R, H, N, F> {
  make(view: View<D, H, N>): Screen<D, E, R, H, N, F>
  withAssets<const A extends Manifest.Entries>(assets: A): {
    make(view: View<D, H, N, { readonly assets: Asset.Values<A> }>): Screen<D, E, R | Asset.Store, H, N, F | Asset.LoadError>
  }
}

export interface Composed<S extends Scene.Any, I extends S, E, R, P, H, N, F> {
  make(layout: Layout<S, H, N>): Stage<S, I, E, R, P, H, N, F>
  withAssets<const A extends Sources<S>>(assets: Registered<S, A>): {
    make(layout: Layout<S, H, N, A>): Stage<S, I, E, R | Asset.Store | Scope.Scope, P | Asset.LoadError, H, N, F>
  }
}

export interface Builder<H, N, F> {
  game<S extends Scene.Any, I extends S, E, R, P>(program: Composition<S, I, E, R, P>): Composed<S, I, E, R, P, H, N, F>
  game<D extends Scene.Spec, E, R>(program: Simulation.Simulation<D, E, R>): Single<D, E, R, H, N, F>
  scene<D extends Scene.Spec>(definition: Scene.Scene<D>, ...args: Scene.InitialArgs<D>): Single<D, never, Scene.Services<D>, H, N, F>
}

/** Supply the drawing vocabulary and a scoped surface. The host owns the only frame loop. */
export function define<H, N, F>(adapter: Adapter<H, N, F>): Builder<H, N, F> {
  function single<D extends Scene.Spec, E, R>(game: Simulation.Simulation<D, E, R>): Single<D, E, R, H, N, F> {
    function screen<A = never, B = never>(
      view: View<D, H, N>, load?: Effect.Effect<unknown, A, B | Scope.Scope>
    ): Screen<D, E, R | B, H, N, F | A> {
      checkSize(view.size)
      return {
        ...view, game, adapter, ...(load && { load }),
        open: canvas => Effect.gen(function*() {
          const device = yield* adapter.open(canvas, view.size, 0)
          const assets = load ? yield* load : undefined
          return {
            resize: device.resize,
            draw: (id: number, frame: Frame<D>, time: number) =>
              device.present([batch(id, view, adapter.draw, frame, assets)], id, time)
          }
        })
      }
    }
    return {
      make: view => screen(view),
      withAssets: assets => ({ make: view => screen(view as View<D, H, N>, Asset.load(assets)) })
    }
  }

  function composed<S extends Scene.Any, I extends S, E, R, P>(
    game: Composition<S, I, E, R, P>
  ): Composed<S, I, E, R, P, H, N, F> {
    return {
      make(layout) {
        validate(game.definition.scenes, layout)
        return { ...layout, game, adapter }
      },
      withAssets(sources) {
        const entries = Object.keys(sources).map(name => {
          const scene = game.definition.scenes.find(scene => scene.spec.name === name)
          if (!scene) throw new TypeError(`Unregistered asset view ${name}`)
          const refs: Manifest.Entries | undefined = sources[name as S["spec"]["name"]]
          return { scene, refs: Object.freeze({ ...refs }) }
        })
        function bind() {
          const assets = new Map<number, unknown>()
          const hooks = entries.map(({ scene, refs }) => Scene.resources(scene, (_, id) => Effect.gen(function*() {
            const values = yield* Asset.load(refs)
            yield* Effect.addFinalizer(() => Effect.sync(() => { assets.delete(id) }))
            assets.set(id, values)
          })))
          return {
            game: new Composition<S, I, E, R | Asset.Store | Scope.Scope, P | Asset.LoadError>(
              game.definition, game.policies, [...game.preparations, ...hooks]
            ),
            assets
          }
        }
        return { make(layout) {
          const view = layout as Layout<S, H, N>
          validate(game.definition.scenes, view)
          return { ...view, game, adapter, bind }
        } }
      }
    }
  }

  function game<S extends Scene.Any, I extends S, E, R, P>(program: Composition<S, I, E, R, P>): Composed<S, I, E, R, P, H, N, F>
  function game<D extends Scene.Spec, E, R>(program: Simulation.Simulation<D, E, R>): Single<D, E, R, H, N, F>
  function game<D extends Scene.Spec, S extends Scene.Any, I extends S, E, R, P>(
    program: Simulation.Simulation<D, E, R> | Composition<S, I, E, R, P>
  ) {
    return program instanceof Composition ? composed(program) : single(program)
  }

  return {
    game,
    scene: <D extends Scene.Spec>(definition: Scene.Scene<D>, ...args: Scene.InitialArgs<D>) =>
      single(Simulation.fromScene(definition, ...args))
  }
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
