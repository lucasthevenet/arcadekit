/**
 * Nodes that draw themselves: sprites, shapes, text and a camera. Add them to a node of a page, most often to one that
 * follows a node of a game, and put a {@link surface} on the page that shows them.
 *
 * They work with every renderer that provides `Renderer2D`, such as `Canvas.layer`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node2D, Session } from "arcadekit"
 * import { Browser, Canvas, Draw2D } from "arcadekit/browser"
 *
 * class Buoy extends Node.Service<Buoy>()("Buoy", {
 *   make: Effect.fnUntraced(function*() {
 *     const size = yield* Node.state(4)
 *     yield* Node2D.place({ x: 90, y: 100 })
 *     yield* Node.process(size.update(n => n + 0.01))
 *     return { size: size.get }
 *   })
 * }) {}
 *
 * class BuoyView extends Node.Service<BuoyView>()("BuoyView", {
 *   make: Effect.fnUntraced(function*(buoy: Node.Observed<typeof Buoy>) {
 *     yield* Draw2D.Circle.add("Body", { x: 0, y: 0, radius: buoy.size, fill: "tomato" })
 *   })
 * }) {}
 *
 * class Page extends Node.Service<Page>()("Page", {
 *   make: Effect.fnUntraced(function*() {
 *     const match = yield* Session.add("Match", Session.local(Node.simulation(Buoy)))
 *     yield* Node.follow(Buoy, BuoyView, { in: match })
 *   })
 * }) {}
 *
 * export const program = Browser.run(Draw2D.surface(Page, { size: [320, 180] }), document.body).pipe(
 *   Effect.provide(Canvas.layer), Effect.scoped
 * )
 * ```
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type * as Camera2D from "../camera/Camera2D.js"
import { type Current, Making, pageOf } from "../internal/node/tree.js"
import { painter, type SurfaceView } from "../internal/page/paint.js"
import { contents, type Stage } from "../internal/page/scene.js"
import type { Showing } from "../internal/page/screen.js"
import type { Drawable } from "../internal/page/views.js"
import * as Node from "../Node.js"
import type { Circle as CircleShape, Image as ImageShape, Rect as RectShape, Text as TextShape } from "./Canvas.js"
import type { Device, PanelSize, Size, Unavailable } from "./Renderer.js"
import type { Sprite as SpriteShape } from "./sprites.js"

/** What a renderer can draw for the nodes of this module. `N` is a shape of it. */
export interface Vocabulary<in out N> {
  readonly circle: (key: string, props: CircleShape) => N
  readonly rect: (key: string, props: RectShape) => N
  readonly text: (key: string, props: TextShape) => N
  readonly image: (key: string, props: ImageShape) => N
  readonly sprite: (key: string, props: SpriteShape) => N
  /** Shapes that let through what is behind them. */
  readonly fade: (key: string, opacity: number, shape: N) => N
}

/** What draws the nodes of this module. The program provides it, as a Layer. */
export class Renderer2D extends Context.Service<Renderer2D, {
  readonly draw: Vocabulary<unknown>
  readonly stage: Stage<any>
  readonly open: (
    canvas: HTMLCanvasElement, size: Size, crossfadeMs: number, host: Scope.Scope
  ) => Effect.Effect<Device<any>, Unavailable, Scope.Scope>
}>()("arcadekit/browser/Draw2D/Renderer2D") {}

/** A value, or an Effect that is asked for it before each displayed frame, such as the health of a tank. */
export type Bound<A> = A | Effect.Effect<A, never, Current>
/** Every prop of a shape, each fixed or bound. */
export type Props<P> = { readonly [K in keyof P]: Bound<P[K]> } & {
  /** Whether it is drawn. It is unless this says otherwise. */
  readonly visible?: Bound<boolean>
  /** From 0, which is not there, to 1. */
  readonly opacity?: Bound<number>
}

/** Read the props that are bound. When none is, there is nothing to run. */
function reading<P extends object>(props: P): () => P | Effect.Effect<P, never, Current> {
  const bound = Object.entries(props).filter(([, value]) => Effect.isEffect(value)) as [string, Effect.Effect<unknown>][]
  if (bound.length === 0) return () => props
  return () => {
    const now = { ...props } as Record<string, unknown>
    return Effect.as(Effect.forEach(bound, ([name, value]) => Effect.map(value, one => { now[name] = one }), { discard: true }), now as P)
  }
}

/** Do something with a value that may be there already. */
const using = <A, B, R>(value: A | Effect.Effect<A, never, R>, use: (value: A) => B) =>
  Effect.isEffect(value) ? Effect.map(value as Effect.Effect<A, never, R>, use) : use(value)

const shape = <P extends object>(draw: (vocabulary: Vocabulary<unknown>, key: string, props: P) => unknown) =>
  Effect.fnUntraced(function*(props: Props<P>) {
    const { draw: vocabulary } = yield* Renderer2D, node = yield* Making
    pageOf(node)
    const key = String(node.id), read = reading(props)
    node.drawings.push({
      _tag: "Shapes",
      draw: () => using(read(), ({ visible = true, opacity = 1, ...now }) => {
        if (!visible) return null
        const made = draw(vocabulary, key, now as never)
        return opacity === 1 ? made : vocabulary.fade(`${key}/fade`, opacity as number, made)
      })
    })
  })

/** A filled circle. */
export class Circle extends Node.Service<Circle>()("Circle", {
  make: shape<CircleShape>((draw, key, props) => draw.circle(key, props))
}) {}
/** A filled rectangle. */
export class Rect extends Node.Service<Rect>()("Rect", {
  make: shape<RectShape>((draw, key, props) => draw.rect(key, props))
}) {}
/** A line of text. */
export class Text extends Node.Service<Text>()("Text", {
  make: shape<TextShape>((draw, key, props) => draw.text(key, props))
}) {}
/** A picture. */
export class Image extends Node.Service<Image>()("Image", {
  make: shape<ImageShape>((draw, key, props) => draw.image(key, props))
}) {}
/** A part of a picture, such as one frame of an animation. */
export class Sprite extends Node.Service<Sprite>()("Sprite", {
  make: shape<SpriteShape>((draw, key, props) => draw.sprite(key, props))
}) {}

/**
 * Looks at the place where it is, so one that is added to a tank's node goes with the tank. The first one of a surface
 * shows everything on it. `Node2D.place` on the node that adds it moves it away from there.
 */
export class Camera extends Node.Service<Camera>()("Camera", {
  make: Effect.fnUntraced(function*({ zoom = 1 }: { readonly zoom?: Bound<Camera2D.Camera["zoom"]> }) {
    const node = yield* Making, read = reading({ zoom })
    pageOf(node)
    node.drawings.push({ _tag: "Camera", look: read })
  })
}) {}

export interface SurfaceOptions {
  /** A fixed size in logical units, or `"fill"` to follow the element. */
  readonly size: PanelSize
  /** Milliseconds to blend from what another node drew here before. */
  readonly crossfadeMs?: number
}

/**
 * Show everything that a node of a page and the nodes below it draw. The page shows it like any HTML view.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const surface = <const T extends Drawable>(
  type: T, options: SurfaceOptions
): SurfaceView<never, unknown, Renderer2D> & Showing<T> => painter<object, unknown, Unavailable>({
  draw: {},
  open: (canvas, size, fade, host) =>
    Effect.flatMap(Renderer2D, renderer => renderer.open(canvas, size, fade, host)) as Effect.Effect<Device<unknown>, Unavailable, Scope.Scope>
}, (live, at) => contents(Context.get(live.tree.services as Context.Context<Renderer2D>, Renderer2D).stage, live, at))(
  type, options, () => null) as never
