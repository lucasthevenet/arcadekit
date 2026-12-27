/**
 * Nodes that draw themselves: sprites, shapes, text, particles and a camera. Add them to a node of a page, most often to one that
 * follows a node of a game, and put them on the page with `Browser.surface`.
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
 *   make: Effect.gen(function*() {
 *     const size = yield* Node.state(4)
 *     yield* Node2D.place({ x: 90, y: 100 })
 *     yield* Node.process(size.update(n => n + 0.01))
 *     return { size: size.get }
 *   })
 * }) {}
 *
 * class BuoyView extends Node.Service<BuoyView>()("BuoyView", {
 *   make: Effect.fn(function*(buoy: Node.Observed<typeof Buoy>) {
 *     yield* Draw2D.Circle.add("Body", { x: 0, y: 0, radius: buoy.size, fill: "tomato" })
 *   })
 * }) {}
 *
 * class Page extends Node.Service<Page>()("Page", {
 *   make: Effect.gen(function*() {
 *     const match = yield* Session.add("Match", Node.simulation(Buoy))
 *     yield* Node.follow(Buoy, BuoyView, { in: match })
 *   })
 * }) {}
 *
 * export const program = Browser.run(Browser.surface(Page, { size: [320, 180] }), document.body).pipe(
 *   Effect.provide(Canvas.layer), Effect.scoped
 * )
 * ```
 */
import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import type { Pose as Playing, SpriteLayer } from "../animation/clips.js"
import type * as Camera2D from "../camera/Camera2D.js"
import { camera } from "../internal/page/camera.js"
import type * as Vec2 from "../math/Vec2.js"
import * as Node from "../Node.js"
import type * as Node2D from "../Node2D.js"
import * as Emitter from "../particles/Particles.js"
import type { Box, Circle as CircleShape, Image as ImageShape, Rect as RectShape, Text as TextShape } from "./Canvas.js"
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
  /**
   * `radius` rounds its corners, up to half of its shorter side. `stroke` is a line inside its edge, and the fill ends where
   * that line begins.
   */
  readonly rect: (key: string, props: RectShape) => N
  /** It is written from `x`, on a line at `y`. */
  readonly text: (key: string, props: TextShape) => N
  readonly image: (key: string, props: ImageShape) => N
  readonly sprite: (key: string, props: SpriteShape) => N
  readonly quads: (key: string, props: Quads) => N
  /** Show only what lies in the box. One in another shows what lies in both. */
  readonly clip: (key: string, box: Box, shapes: readonly N[]) => N
  /** A shape that lets through what is behind it. One in another lets through more. */
  readonly fade: (key: string, opacity: number, shape: N) => N
  /**
   * Draw an element that is in the canvas, as the browser showed it last. Nothing, before it did. Leave this out when the
   * renderer or the browser cannot do that. Fields and HTML then lie over the canvas.
   */
  readonly element?: (key: string, props: ElementShape) => N
}

/** An element that is drawn, and where. */
export interface ElementShape extends Box { readonly element: HTMLElement }

/** What draws the nodes of this module. The program provides it, as a Layer. */
export class Renderer2D extends Context.Service<Renderer2D, Renderer.Drawer<any, Node2D.Pose> & {
  readonly draw: Vocabulary<unknown>
}>()("arcadekit/browser/Draw2D/Renderer2D") {}

/** Every prop of a shape, each fixed or bound. */
export type Props<P> = Renderer.Props<P & Seen>
/** How much is seen of something. */
export interface Seen {
  /** Whether it is drawn. It is unless this says otherwise. */
  readonly visible?: boolean
  /** From 0, which is not there, to 1. */
  readonly opacity?: number
}
/** A shape with a picture that may still be loading, and is not drawn before it is there. */
type Pictured<P extends { readonly image: unknown }> = Omit<P, "image"> & { readonly image: P["image"] | undefined }

const nodes = Renderer.nodes(Renderer2D)

function opacityOf({ visible = true, opacity = 1 }: Seen) {
  if (!(opacity >= 0 && opacity <= 1)) throw new RangeError(`Invalid opacity ${opacity}`)
  return visible ? opacity : undefined
}
const shape = <P extends object>(draw: (vocabulary: Vocabulary<unknown>, key: string, props: P) => unknown) =>
  nodes.shape<P & Seen>(({ draw: vocabulary }, key, props) => {
    const { visible: _, opacity: __, ...own } = props, opacity = opacityOf(props)
    const made = opacity === undefined ? null : draw(vocabulary, key, own as unknown as P)
    return made === null || opacity === undefined || opacity === 1 ? made : vocabulary.fade(`${key}/fade`, opacity, made)
  })
const pictured = <P extends { readonly image: unknown }>(draw: (vocabulary: Vocabulary<unknown>, key: string, props: P) => unknown) =>
  shape<Pictured<P>>((vocabulary, key, props) => props.image === undefined ? null : draw(vocabulary, key, props as unknown as P))

/** A filled circle. */
export class Circle extends Node.Service<Circle>()("Circle", {
  make: shape<CircleShape>((draw, key, props) => draw.circle(key, props))
}) {}
/** A filled rectangle. `radius` rounds its corners, and `stroke` is a line inside its edge. */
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
/** A part of a picture. For one that changes with time, use {@link AnimatedSprite}. */
export class Sprite extends Node.Service<Sprite>()("Sprite", {
  make: pictured<SpriteShape>((draw, key, props) => draw.sprite(key, props))
}) {}

export interface AnimatedSpriteProps extends Omit<Pictured<SpriteShape>, "region"> {
  /** What a player of `Animation.sprites` offers as its `pose`. */
  readonly pose: Playing<SpriteLayer>
}
/**
 * What an animation shows of its sheet now, with `image` as the picture of that sheet. While one clip fades into another it
 * draws both.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Animation } from "arcadekit/animation"
 * import { Asset } from "arcadekit/assets"
 * import { Draw2D } from "arcadekit/browser"
 *
 * const Torch = Animation.sprites({
 *   sheet: Animation.sheet({ width: 16, height: 16, columns: 4, rows: 1 }),
 *   initial: "Burn", clips: { Burn: { frames: [0, 1, 2, 3], ticks: 6 } }
 * })
 *
 * export class TorchView extends Node.Service<TorchView>()("TorchView", {
 *   make: Effect.gen(function*() {
 *     const image = yield* Node.load(Asset.texture("/torch.png"))
 *     const { pose } = yield* Animation.add("Flame", Torch)
 *     yield* Draw2D.AnimatedSprite.add("Torch", { image, pose, x: -8, y: -16, width: 16, height: 16 })
 *   })
 * }) {}
 * ```
 */
export class AnimatedSprite extends Node.Service<AnimatedSprite>()("AnimatedSprite", {
  make: nodes.shape<AnimatedSpriteProps & Seen>(({ draw }, key, props) => {
    const { image, pose, visible: _, opacity: __, ...box } = props, opacity = opacityOf(props)
    if (image === undefined || opacity === undefined) return null
    // The newest clip is the first of a pose, and what is drawn last is in front.
    return pose.toReversed().map(({ region, weight }, i) => {
      const own = `${key}/${i}`, sprite = draw.sprite(own, { ...box, image, region }), seen = opacity * weight
      return seen === 1 ? sprite : draw.fade(`${own}/fade`, seen, sprite)
    })
  })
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
 *   make: Effect.gen(function*() {
 *     const place = yield* Node2D.place({ x: 0, y: 40 }), crashed = yield* Node.signal()
 *     yield* Node.process(place.update(at => ({ ...at, x: at.x + 3 })))
 *     yield* Node.after("1 second", Effect.andThen(crashed.emit(), Node.free))
 *     return { crashed }
 *   })
 * }) {}
 *
 * export class KartView extends Node.Service<KartView>()("KartView", {
 *   make: Effect.fn(function*(kart: Node.Observed<typeof Kart>) {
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

/** How a camera follows the node that adds it. Lengths are in units of the world. */
export interface CameraProps {
  /** Units of the surface for each unit of the world. It is 1 unless this says otherwise. */
  readonly zoom?: Camera2D.Camera["zoom"]
  /**
   * The part of the world that it stops at the edges of, such as a `Bounds2`. A side that is left out is open. When the part
   * is smaller than the view, it is in the middle. Only an `offset` can show what is past it.
   */
  readonly bounds?: { readonly min?: Partial<Vec2.Vec2>; readonly max?: Partial<Vec2.Vec2> }
  /**
   * How far the picture is moved from where the camera would be otherwise, such as for a shake. It comes last, so nothing
   * smooths it and it can go past the bounds. It is the same whichever way the node is turned.
   */
  readonly offset?: Vec2.Vec2
  /** The full size of the box around the middle in which the node can move before the camera follows. */
  readonly deadZone?: Vec2.Vec2
  /**
   * How fast it catches up with its node, as a rate per second. With 5 it goes 99% of the way in a second, on a slow
   * display as on a fast one. Without a value it is never behind.
   */
  readonly smoothing?: number | undefined
}
/** What a camera offers. */
export interface Looking {
  /** Be on the node at once, such as after a teleport. Without this, a camera with `smoothing` glides there. */
  readonly snap: Effect.Effect<void>
  /**
   * The point of the world at a point of the surface, as the camera was last drawn. Give the point in units of the surface,
   * from its top left. Nothing, before the first draw.
   */
  readonly screenToWorld: (point: Vec2.Vec2) => Effect.Effect<Vec2.Vec2 | undefined>
}
/**
 * Looks at the place where it is, so one that is added to a tank's node goes with the tank. The first one of a surface
 * shows everything on it. `Node2D.place` on the node that adds it moves it away from there. It stays upright, whatever
 * turns the node.
 *
 * It starts on its node. What it has caught up with belongs to the surface, so it is in no checkpoint, and a rollback
 * only moves the node.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node2D } from "arcadekit"
 * import { Draw2D } from "arcadekit/browser"
 *
 * class Rover extends Node.Service<Rover>()("Rover", {
 *   make: Effect.gen(function*() {
 *     const place = yield* Node2D.place({ x: 100, y: 240 }), warped = yield* Node.signal()
 *     yield* Node.process(place.update(at => ({ ...at, x: at.x + 2 })))
 *     yield* Node.after("5 seconds", Effect.andThen(place.set({ x: 100, y: 240, angle: 0 }), warped.emit()))
 *     return { warped }
 *   })
 * }) {}
 *
 * export class RoverView extends Node.Service<RoverView>()("RoverView", {
 *   make: Effect.fn(function*(rover: Node.Observed<typeof Rover>) {
 *     yield* Draw2D.Circle.add("Body", { x: 0, y: 0, radius: 14, fill: "tomato" })
 *     const camera = yield* Draw2D.Camera.add("Camera", {
 *       zoom: 1.5, bounds: { min: { x: 0, y: 0 }, max: { x: 1920, y: 960 } },
 *       deadZone: { x: 60, y: 90 }, smoothing: 5
 *     })
 *     yield* Node.connect(rover.warped, () => camera.snap)
 *   })
 * }) {}
 * ```
 */
export class Camera extends Node.Service<Camera>()("Camera", { make: camera(Renderer2D) }) {}

/**
 * Make what this node and those below it draw a picture of its own, over everything outside of it, such as a HUD. The
 * camera of the rest does not move it. It can have a camera too, and without one it is drawn from the corner of the
 * surface.
 *
 * What is drawn in the plane lies over a world in space without one, and this does nothing to that world.
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const layer = nodes.layer

/**
 * Hide this node with everything below it, or let what is behind them through. What `opacity` says multiplies with that of
 * what is around the node. Each shape is faded by itself, so two of them that lie over each other show both.
 *
 * It is about what is drawn. A hidden node goes on, and a camera below it still looks. A world in space is not changed.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Draw2D } from "arcadekit/browser"
 *
 * export class Hint extends Node.Service<Hint>()("Hint", {
 *   make: Effect.gen(function*() {
 *     const left = yield* Node.state(1)
 *     yield* Node.process(left.update(n => Math.max(0, n - 0.02)))
 *     yield* Draw2D.item({ opacity: left.get })
 *     yield* Draw2D.Rect.add("Back", { x: 0, y: 0, width: 120, height: 24, fill: "#223", radius: 6 })
 *     yield* Draw2D.Text.add("Text", { x: 8, y: 16, value: "Jump with Space", font: "12px sans-serif", fill: "white" })
 *   })
 * }) {}
 * ```
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const item = nodes.item<Seen>(opacityOf, ({ draw }) => draw.fade)

