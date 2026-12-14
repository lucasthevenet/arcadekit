import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as Game from "../Game.js"
import type * as Input from "../Input.js"
import * as Scene from "../Scene.js"
import { Asset, type Manifest } from "../assets/index.js"

interface Shape {
  readonly x: number
  readonly y: number
  readonly fill: string
}
interface Circle extends Shape { readonly radius: number }
interface Rect extends Shape { readonly width: number; readonly height: number }
interface Image extends Omit<Rect, "fill"> { readonly image: CanvasImageSource }
interface Text extends Shape { readonly value: string; readonly font: string }

export type Node =
  | (Circle & { readonly _tag: "Circle"; readonly key: string })
  | (Rect & { readonly _tag: "Rect"; readonly key: string })
  | (Image & { readonly _tag: "Image"; readonly key: string })
  | (Text & { readonly _tag: "Text"; readonly key: string })

const draw = {
  circle: (key: string, props: Circle): Node => ({ ...props, key, _tag: "Circle" }),
  rect: (key: string, props: Rect): Node => ({ ...props, key, _tag: "Rect" }),
  image: (key: string, props: Image): Node => ({ ...props, key, _tag: "Image" }),
  text: (key: string, props: Text): Node => ({ ...props, key, _tag: "Text" })
}

export interface Frame<D extends Scene.Spec> extends Scene.State<D> {
  readonly alpha: number
  readonly dropped: number
  readonly backlog: number
  readonly lerp: (read: (model: Scene.Model<D>) => number) => number
}

export type Bindings<D extends Scene.Spec> = {
  readonly [K in keyof Scene.Controls<D>]?: Scene.Controls<D>[K] extends number ? Input.Keys : Input.Key
}

export interface Panel<D extends Scene.Spec, Extra = unknown> {
  readonly bindings?: Bindings<D>
  readonly onPress?: Readonly<Record<string, Scene.Intent<D>>>
  readonly view: (h: typeof draw, frame: Frame<D> & Extra) => Node | readonly Node[]
}

export interface View<D extends Scene.Spec> extends Panel<D> {
  readonly size: readonly [number, number]
}

export interface Screen<D extends Scene.Spec, E = never, R = never> extends View<D> {
  readonly game: Game.Game<D, E, R>
}

export type ScenePanel<D extends Scene.Spec, S extends Scene.Any, Extra = unknown> = Panel<D, Extra> & {
  /** Local navigation shortcuts consumed on the next tick, subject to gameplay routes. */
  readonly onTransition?: Readonly<Record<string, Scene.Transition<S>>>
}

type Sources<S extends Scene.Any> = Partial<Record<S["spec"]["name"], Manifest.Entries>>
type Registered<S extends Scene.Any, A> = A & Record<Exclude<keyof A, S["spec"]["name"]>, never>
type ViewAssets<A, K extends PropertyKey> = A extends Record<K, infer Entries extends Manifest.Entries>
  ? { readonly assets: Asset.Values<Entries> }
  : unknown

export interface Layout<S extends Scene.Any, A extends Sources<S> = {}> {
  readonly size: readonly [number, number]
  /** Presentation time only. A foreground switch is immediate by default. */
  readonly crossfadeMs?: number
  readonly views: { readonly [T in S as T["spec"]["name"]]: ScenePanel<T["spec"], S, ViewAssets<A, T["spec"]["name"]>> }
}

export interface Stage<S extends Scene.Any, I extends S, E, R, P> extends Layout<S> {
  readonly game: Game.Composition<S, I, E, R, P>
  /** Each mounted host has its own instance ids and resource leases. */
  readonly bind?: () => {
    readonly game: Game.Composition<S, I, E, R, P>
    readonly assets: ReadonlyMap<number, unknown>
  }
}

export function game<S extends Scene.Any, I extends S, E, R, P>(program: Game.Composition<S, I, E, R, P>): {
  make(layout: Layout<S>): Stage<S, I, E, R, P>
  withAssets<const A extends Sources<S>>(assets: Registered<S, A>): {
    make(layout: Layout<S, A>): Stage<S, I, E, R | Asset.Store | Scope.Scope, P | Asset.LoadError>
  }
}
export function game<D extends Scene.Spec, E, R>(program: Game.Game<D, E, R>): {
  make(view: View<D>): Screen<D, E, R>
}
export function game<D extends Scene.Spec, S extends Scene.Any, I extends S, E, R, P>(
  program: Game.Game<D, E, R> | Game.Composition<S, I, E, R, P>
) {
  function validate(view: View<D> | Layout<S>) {
    if (!view.size.every(n => Number.isSafeInteger(n) && n > 0)) throw new RangeError("Invalid canvas size")
    if (program instanceof Game.Composition) {
      if ("crossfadeMs" in view && (!Number.isFinite(view.crossfadeMs) || view.crossfadeMs < 0)) {
        throw new RangeError("Expected a nonnegative crossfade duration")
      }
      for (const scene of program.definition.scenes) {
        if (!("views" in view) || !Object.hasOwn(view.views, scene.spec.name)) {
          throw new TypeError(`Missing canvas view for ${scene.spec.name}`)
        }
        const panel = view.views[scene.spec.name as keyof typeof view.views] as ScenePanel<S["spec"], S>
        for (const code of Object.keys(panel.onTransition ?? {})) {
          if (Object.hasOwn(panel.onPress ?? {}, code)) throw new TypeError(`Conflicting key binding ${code}`)
        }
      }
    }
  }
  function withAssets<const A extends Sources<S>>(sources: Registered<S, A>) {
    if (!(program instanceof Game.Composition)) throw new TypeError("Expected a composed game")
    const game = program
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
        game: new Game.Composition<S, I, E, R | Asset.Store | Scope.Scope, P | Asset.LoadError>(
          game.definition, game.policies, [...game.preparations, ...hooks]
        ),
        assets
      }
    }
    return {
      make(layout: Layout<S, A>): Stage<S, I, E, R | Asset.Store | Scope.Scope, P | Asset.LoadError> {
        // The driver supplies each panel's extra frame fields by instance id.
        const view = layout as Layout<S>
        validate(view)
        return { ...view, game, bind }
      }
    }
  }
  if (program instanceof Game.Composition) {
    return {
      make(layout: Layout<S>) {
        validate(layout)
        return { ...layout, game: program }
      },
      withAssets
    }
  }
  return {
    make(view: View<D>) {
      validate(view)
      return { ...view, game: program }
    }
  }
}

export function scene<D extends Scene.Spec>(definition: Scene.Scene<D>, ...options: Scene.InitialArgs<D>) {
  return game(Game.fromScene(definition, ...options))
}

/** Draw one interpolated frame. No state is written back to the simulation. */
export function render<D extends Scene.Spec>(
  ctx: CanvasRenderingContext2D, screen: View<D>, frame: Frame<D>
) {
  ctx.clearRect(0, 0, ...screen.size)
  paint(ctx, screen, frame)
}

/** Draw a single scene on the shared surface, leaving lower layers in place. */
export function paint<D extends Scene.Spec>(ctx: CanvasRenderingContext2D, panel: Panel<D>, frame: Frame<D>) {
  const output = panel.view(draw, frame)
  const nodes: readonly Node[] = Array.isArray(output) ? output : [output]
  const keys = new Set<string>()
  for (const node of nodes) {
    if (keys.has(node.key)) throw new TypeError(`Duplicate canvas key ${node.key}`)
    keys.add(node.key)
    if (node._tag === "Image") {
      ctx.drawImage(node.image, node.x, node.y, node.width, node.height)
      continue
    }
    ctx.fillStyle = node.fill
    switch (node._tag) {
      case "Circle":
        ctx.beginPath()
        ctx.arc(node.x, node.y, node.radius, 0, 2 * Math.PI)
        ctx.fill()
        break
      case "Rect":
        ctx.fillRect(node.x, node.y, node.width, node.height)
        break
      case "Text":
        ctx.font = node.font
        ctx.fillText(node.value, node.x, node.y)
        break
    }
  }
}
