/**
 * Nodes that draw themselves: sprites, shapes, text, particles and a camera. Add them to a node of a page, most often to one that
 * follows a node of a game, and put a {@link surface} on the page that shows them.
 *
 * They look the same with every renderer that provides `Renderer2D`: `Canvas.layer`, `Pixi.layer` from
 * `@arcadekit/pixi`, `Vgpu.layer` from `@arcadekit/vgpu`, or `Gpu.layer` from `@arcadekit/gpu`.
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
import type * as Camera2D from "../camera/Camera2D.js"
import * as Node from "../Node.js"
import type * as Node2D from "../Node2D.js"
import * as Emitter from "../particles/Particles.js"
import type { Circle as CircleShape, Image as ImageShape, Rect as RectShape, Text as TextShape } from "./Canvas.js"
import * as Renderer from "./Renderer.js"
import type { Sprite as SpriteShape } from "./sprites.js"

export type { Bound } from "./Renderer.js"

/** Squares that are each turned and coloured in their own way, such as particles. */
export interface Quads {
  /** Without a picture they are plain. With one, `tint` multiplies its colours. */
  readonly image: CanvasImageSource | undefined
  /** `"add"` makes what is behind them brighter, as light does. */
  readonly blend: "normal" | "add"
  readonly count: number
  /** Write one of them. What it writes to is used again for the next one. */
  readonly write: (out: Emitter.Quad, index: number) => void
}

/** What a renderer can draw for the nodes of this module. `N` is a shape of it. */
export interface Vocabulary<in out N> {
  readonly circle: (key: string, props: CircleShape) => N
  readonly rect: (key: string, props: RectShape) => N
  /** It is written from `x`, on a line at `y`. */
  readonly text: (key: string, props: TextShape) => N
  readonly image: (key: string, props: ImageShape) => N
  readonly sprite: (key: string, props: SpriteShape) => N
  readonly quads: (key: string, props: Quads) => N
  /** Shapes that let through what is behind them. */
  readonly fade: (key: string, opacity: number, shape: N) => N
}

/** What draws the nodes of this module. The program provides it, as a Layer. */
export class Renderer2D extends Context.Service<Renderer2D, Renderer.Drawer<any, Node2D.Pose> & {
  readonly draw: Vocabulary<unknown>
}>()("arcadekit/browser/Draw2D/Renderer2D") {}

/** Every prop of a shape, each fixed or bound. */
export type Props<P> = Renderer.Props<P & {
  /** Whether it is drawn. It is unless this says otherwise. */
  readonly visible?: boolean
  /** From 0, which is not there, to 1. */
  readonly opacity?: number
}>
/** A shape with a picture that may still be loading, and is not drawn before it is there. */
type Pictured<P extends { readonly image: unknown }> = Omit<P, "image"> & { readonly image: P["image"] | undefined }

const nodes = Renderer.nodes(Renderer2D)

const shape = <P extends object>(draw: (vocabulary: Vocabulary<unknown>, key: string, props: P) => unknown) =>
  nodes.shape<P & { readonly visible?: boolean; readonly opacity?: number }>(({ draw: vocabulary }, key, props) => {
    const { visible = true, opacity = 1, ...own } = props
    if (!(opacity >= 0 && opacity <= 1)) throw new RangeError(`Invalid opacity ${opacity}`)
    const made = visible ? draw(vocabulary, key, own as unknown as P) : null
    return made === null || opacity === 1 ? made : vocabulary.fade(`${key}/fade`, opacity, made)
  })
const pictured = <P extends { readonly image: unknown }>(draw: (vocabulary: Vocabulary<unknown>, key: string, props: P) => unknown) =>
  shape<Pictured<P>>((vocabulary, key, props) => props.image === undefined ? null : draw(vocabulary, key, props as unknown as P))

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
/** A picture. Give it one that `Node.load` gives, and it is drawn once that is there. */
export class Image extends Node.Service<Image>()("Image", {
  make: pictured<ImageShape>((draw, key, props) => draw.image(key, props))
}) {}
/** A part of a picture, such as one frame of an animation. */
export class Sprite extends Node.Service<Sprite>()("Sprite", {
  make: pictured<SpriteShape>((draw, key, props) => draw.sprite(key, props))
}) {}

export interface ParticlesProps extends Omit<Emitter.Config, "rate"> {
  /** Mean births per tick. Bind it to let smoke come only while something burns. It is 0 unless this says otherwise. */
  readonly rate?: Renderer.Bound<number>
  /** What each of them shows, in place of a plain square. Without a value it is still loading, and none is drawn. */
  readonly image?: Renderer.Bound<CanvasImageSource | undefined>
  /** `"add"` makes what is behind them brighter, for sparks and flames. */
  readonly blend?: Renderer.Bound<Quads["blend"]>
  /** Whether they are drawn. They go on moving either way. */
  readonly visible?: Renderer.Bound<boolean>
}
/**
 * Sparks, smoke and other small things without a node each. They are born where this node is and then stay behind in the
 * picture, whatever carries the node. `rate` lets them flow, and `burst` emits many at once. They take one step on each
 * tick and are drawn on their way between two.
 *
 * They end with the node. Give `drain` to `Node.ending`, and the node stays until the last of them is gone.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node2D } from "arcadekit"
 * import { Draw2D } from "arcadekit/browser"
 *
 * class Kart extends Node.Service<Kart>()("Kart", {
 *   make: Effect.fnUntraced(function*() {
 *     const place = yield* Node2D.place({ x: 0, y: 40 }), crashed = yield* Node.signal()
 *     yield* Node.process(place.update(at => ({ ...at, x: at.x + 3 })))
 *     yield* Node.after("1 second", Effect.andThen(crashed.emit(), Node.free))
 *     return { crashed }
 *   })
 * }) {}
 *
 * export class KartView extends Node.Service<KartView>()("KartView", {
 *   make: Effect.fnUntraced(function*(kart: Node.Observed<typeof Kart>) {
 *     yield* Draw2D.Rect.add("Body", { x: -8, y: -4, width: 16, height: 8, fill: "tomato" })
 *     const smoke = yield* Draw2D.Particles.add("Smoke", {
 *       capacity: 300, rate: 1, lifetime: [20, 40], speed: [0.2, 1], size: [4, 12], colors: [0x888888]
 *     })
 *     yield* Node.connect(kart.crashed, () => smoke.burst(60))
 *     yield* Node.ending(smoke.drain)
 *   })
 * }) {}
 * ```
 */
export class Particles extends Node.Service<Particles>()("Particles", {
  make: nodes.particles<ParticlesProps>()(
    Emitter.make, ({ x, y, angle = 0 }: Node2D.At): Node2D.Pose => ({ x, y, angle }),
    ({ draw }, key, emitter, props) => "image" in props && props.image === undefined ? null : draw.quads(key, {
      image: props.image, blend: props.blend ?? "normal", count: props.visible === false ? 0 : emitter.count,
      write: (out, index) => emitter.write(out, index, props.alpha)
    })
  )
}) {}

/**
 * Looks at the place where it is, so one that is added to a tank's node goes with the tank. The first one of a surface
 * shows everything on it. `Node2D.place` on the node that adds it moves it away from there.
 */
export class Camera extends Node.Service<Camera>()("Camera", {
  make: nodes.camera<{ readonly zoom?: Camera2D.Camera["zoom"] }>()
}) {}

/**
 * Make what this node and those below it draw a picture of its own, over everything outside of it, such as a HUD. The
 * camera of the rest does not move it. It can have a camera too, and without one it is drawn from the corner of the
 * surface.
 *
 * It can also lie over a world in space, if one renderer draws both. That is so for `Gpu.surface` of `@arcadekit/gpu`.
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const layer = nodes.layer

export interface SurfaceOptions {
  /** A fixed size in logical units, or `"fill"` to follow the element. */
  readonly size: Renderer.PanelSize
  /** Milliseconds to blend from what another node drew here before. */
  readonly crossfadeMs?: number
}

/**
 * Show everything that a node of a page and the nodes below it draw. The page shows it like any HTML view.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const surface = nodes.surface
