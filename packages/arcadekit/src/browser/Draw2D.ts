/**
 * Nodes that draw themselves: sprites, shapes, text, particles and a camera. Add them to a node of a page, most often to one that
 * follows a node of a game, and put them on the page with `Browser.surface`.
 *
 * They look the same with every renderer that provides `Renderer2D`: `Canvas.layer`, `Pixi.layer` from
 * `@arcadekit/pixi`, or `Gpu.layer` from `@arcadekit/gpu`.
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
 *     yield* Node.process(Effect.flatMap(Node.delta, dt => size.update(n => n + 0.6 * dt)))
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
import * as Effect from "effect/Effect"
import type { Pose as Playing, SpriteLayer } from "../animation/clips.js"
import { type Look2D, optics2D } from "../internal/page/camera2d.js"
import { scales, viewports } from "../internal/page/scene.js"
import { beyond, define, given, shaded } from "../internal/page/shading.js"
import type { Bounds2 } from "../math/Bounds2.js"
import type { Mat3 } from "../math/Mat3.js"
import type { Vec2 } from "../math/Vec2.js"
import * as Node from "../Node.js"
import type * as Node2D from "../Node2D.js"
import * as Emitter from "../particles/Particles.js"
import type { Box, Circle as CircleShape, Image as ImageShape, Rect as RectShape, Text as TextShape } from "./Canvas.js"
import * as Renderer from "./Renderer.js"
import type { Sprite as SpriteShape } from "./sprites.js"

export type { Bound } from "./Renderer.js"
export type { Drag } from "../internal/page/camera2d.js"
export { ShaderError } from "../internal/page/shading.js"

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
  /**
   * Its `image` can be a `<canvas>` that shows something else in each frame, as for one with a shader, and `Pictures.changes`
   * says whether it does.
   */
  readonly sprite: (key: string, props: SpriteShape) => N
  readonly quads: (key: string, props: Quads) => N
  /** Show only what lies in the box. One in another shows what lies in both. */
  readonly clip: (key: string, box: Box, shapes: readonly N[]) => N
  /**
   * Draw shapes through a matrix, which can make them wider than high, lean them over or mirror them. It can always be
   * turned around, because what has no size is left out. A text and a round corner stay sharp, however large they get.
   */
  readonly transform: (key: string, matrix: Mat3, shapes: readonly N[]) => N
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
/** How a node is drawn, with everything below it. */
export interface Item extends Seen {
  /**
   * How many times as large it is, or that for each of its own axes. Below 0 it is mirrored, so `{ x: -1, y: 1 }` looks the
   * other way, and at 0 nothing is seen of it.
   */
  readonly scale?: number | Vec2
  /** The point that stays where it is when it is scaled, such as its feet. It is seen from the node, whose origin it is by default. */
  readonly pivot?: Vec2
}
/** A shape with a picture that may still be loading, and is not drawn before it is there. */
type Pictured<P extends { readonly image: unknown }> = Omit<P, "image"> & { readonly image: P["image"] | undefined }

const nodes = Renderer.nodes(Renderer2D)

/** What a page hands to a shader, by what GLSL calls it. */
export interface Kinds {
  readonly float: number
  readonly vec2: readonly [number, number]
  readonly vec3: readonly [number, number, number]
  readonly vec4: readonly [number, number, number, number]
}
/** The kind of each number that a shader takes. */
export type Uniforms = Readonly<Record<string, keyof Kinds>>
/** The numbers for a shader that takes these. */
export type Numbers<U extends Uniforms> = { readonly [K in keyof U]: Kinds[U[K]] }

declare const numbered: unique symbol
/** A shader with its numbers, for the `shader` of a sprite. */
export interface Shaded { readonly [numbered]: true }
/** Give it its numbers. One without `uniforms` takes none. */
export interface Shader<U extends Uniforms> {
  (...numbers: keyof U extends never ? [] : [numbers: Numbers<U>]): Shaded
}

/** What a {@link shader} is made of. */
export interface ShaderOptions<U extends Uniforms> {
  /** For errors. */
  readonly name: string
  /** The numbers that the page can change, by their names in the shader. */
  readonly uniforms?: U
  /** How many pixels of the picture it draws beyond each side of the sprite, such as 1 for a thin outline. It is 0 by default. */
  readonly reach?: number
  /**
   * GLSL ES 3.00 that defines `vec4 shade(vec2 at)`, the color of one pixel. `at` counts in pixels of the picture from the
   * upper left of the sprite, and the middle of the first pixel is at `vec2(.5)`. It has:
   *
   * - `vec4 picture(vec2 at)`, the pixel of the sprite there. Outside of the sprite it is clear, also in a sheet.
   * - `vec2 size`, how many pixels the sprite has.
   * - every one of the `uniforms`.
   *
   * Colors are sRGB as stored, and already multiplied by their alpha. So white over a pixel `c` is `vec3(c.a)`, and `c * .5`
   * is half as much of it.
   */
  readonly fragment: string
}
/**
 * Write how a sprite looks, pixel by pixel. Define it once, outside of the nodes. Every shader that is defined is compiled
 * before the next picture of the page, so a wrong one is heard of at the start and not when it is first seen.
 *
 * It makes a new picture, which is then drawn like any other: scaled, turned, faded and cut. It has no clock. Give it a
 * number from the game or the page.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Asset } from "arcadekit/assets"
 * import { Draw2D } from "arcadekit/browser"
 *
 * const White = Draw2D.shader({
 *   name: "White", uniforms: { amount: "float" },
 *   fragment: `vec4 shade(vec2 at) {
 *     vec4 c = picture(at);
 *     return vec4(mix(c.rgb, vec3(c.a), amount), c.a);
 *   }`
 * })
 *
 * class Slime extends Node.Service<Slime>()("Slime", {
 *   make: Effect.gen(function*() {
 *     const hurt = yield* Node.state(1)
 *     yield* Node.process(Effect.flatMap(Node.delta, dt => hurt.update(n => Math.max(0, n - 4 * dt))))
 *     return { hurt: hurt.get }
 *   })
 * }) {}
 *
 * export class SlimeView extends Node.Service<SlimeView>()("SlimeView", {
 *   make: Effect.fn(function*(slime: Node.Observed<typeof Slime>) {
 *     const image = yield* Node.load(Asset.texture("/slime.png"))
 *     const shader = Effect.map(slime.hurt, amount => amount > 0 ? White({ amount }) : undefined)
 *     yield* Draw2D.Image.add("Body", { image, x: -16, y: -16, width: 32, height: 32, shader })
 *   })
 * }) {}
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function shader<const U extends Uniforms = {}>(options: ShaderOptions<U>): Shader<U> {
  const source = define(options)
  return (...[numbers = {}]) => given(source, numbers)
}
/** For the props of {@link Image}, {@link Sprite} and {@link AnimatedSprite}. */
interface Shades {
  /**
   * What makes its picture. Give none while there is nothing to see of it, because each change of a number makes the picture
   * again. Without WebGL 2 the sprite is drawn as it is.
   */
  readonly shader?: Shaded | undefined
}

function opacityOf({ visible = true, opacity = 1 }: Seen) {
  if (!(opacity >= 0 && opacity <= 1)) throw new RangeError(`Invalid opacity ${opacity}`)
  return visible ? opacity : undefined
}
const shape = <P extends object>(draw: (vocabulary: Vocabulary<unknown>, key: string, props: P) => unknown, reaches?: Renderer.Reaches<P>) =>
  nodes.shape<P & Seen>(({ draw: vocabulary }, key, props) => {
    const { visible: _, opacity: __, ...own } = props, opacity = opacityOf(props)
    const made = opacity === undefined ? null : draw(vocabulary, key, own as unknown as P)
    return made === null || opacity === undefined || opacity === 1 ? made : vocabulary.fade(`${key}/fade`, opacity, made)
  }, reaches as Renderer.Reaches<P & Seen> | undefined)
/** Below zero, a width reaches to the left and a height up. */
const boxOf = ({ x, y, width, height }: Box): Bounds2 =>
  ({ min: { x: Math.min(x, x + width), y: Math.min(y, y + height) }, max: { x: Math.max(x, x + width), y: Math.max(y, y + height) } })
/** How many pixels of its picture a shader draws beyond a sprite says nothing before that picture is there. */
const framed = {
  of: ["x", "y", "width", "height", "shader"], extent: (props: Box & Shades) => beyond(props.shader) ? undefined : boxOf(props)
} as const
const pictured = <P extends Box & Shades & { readonly image: unknown }>(draw: (vocabulary: Vocabulary<unknown>, key: string, props: P) => unknown) =>
  shape<Pictured<P>>((vocabulary, key, props) => props.image === undefined ? null : draw(vocabulary, key, props as unknown as P),
    framed as unknown as Renderer.Reaches<Pictured<P>>)

/** A filled circle. */
export class Circle extends Node.Service<Circle>()("Circle", {
  make: shape<CircleShape>((draw, key, props) => draw.circle(key, props), {
    of: ["x", "y", "radius"], extent: ({ x, y, radius }) => boxOf({ x: x - radius, y: y - radius, width: 2 * radius, height: 2 * radius })
  })
}) {}
/** A filled rectangle. `radius` rounds its corners, and `stroke` is a line inside its edge. */
export class Rect extends Node.Service<Rect>()("Rect", {
  make: shape<RectShape>((draw, key, props) => draw.rect(key, props), { of: ["x", "y", "width", "height"], extent: boxOf })
}) {}
/** A line of text. */
export class Text extends Node.Service<Text>()("Text", {
  make: shape<TextShape>((draw, key, props) => draw.text(key, props))
}) {}
/** A picture. Give it one that `Node.load` gives, and it is drawn once that is there. */
export class Image extends Node.Service<Image>()("Image", {
  make: pictured<ImageShape & Shades>((draw, key, { shader, ...props }) => {
    const made = shaded(shader, props)
    return made ? draw.sprite(key, made) : draw.image(key, props)
  })
}) {}
/** A part of a picture. For one that changes with time, use {@link AnimatedSprite}. */
export class Sprite extends Node.Service<Sprite>()("Sprite", {
  make: pictured<SpriteShape & Shades>((draw, key, { shader, ...props }) => draw.sprite(key, shaded(shader, props) ?? props))
}) {}

export interface AnimatedSpriteProps extends Omit<Pictured<SpriteShape & Shades>, "region"> {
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
    const { image, pose, shader, visible: _, opacity: __, ...box } = props, opacity = opacityOf(props)
    if (image === undefined || opacity === undefined) return null
    // The newest clip is the first of a pose, and what is drawn last is in front.
    return pose.toReversed().map(({ region, weight }, i) => {
      const own = `${key}/${i}`, part = { ...box, image, region }, seen = opacity * weight
      const sprite = draw.sprite(own, shaded(shader, part) ?? part)
      return seen === 1 ? sprite : draw.fade(`${own}/fade`, seen, sprite)
    })
  }, framed)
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
 *     yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(at => ({ ...at, x: at.x + 180 * dt }))))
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

/**
 * The props of a {@link Camera}. They work in this order: the node pulls the camera along by its `drag`, the `limits` hold
 * it back, and `smoothing` takes it there. `offset` comes last.
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export type CameraProps = Look2D

/**
 * Looks at the place where it is, so one that is added to a tank's node goes with the tank. A surface, a {@link layer} and
 * a {@link viewport} are each seen through one camera, the current one. That is the first in the tree, until another one
 * says `makeCurrent`.
 *
 * It takes one step on each tick, after everything else has moved, and is drawn on its way between two.
 *
 * In a handler it answers for the picture that was drawn last, which is what the player saw. In a prop or a paint it
 * answers for the one that is being drawn.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node, Node2D, Seat } from "arcadekit"
 * import { Browser, Draw2D } from "arcadekit/browser"
 * import { Bounds2, Vec2 } from "arcadekit/math"
 *
 * const Pad = Input.actions("Boat", { Tap: Input.button() })
 * const sea = Bounds2.make(Vec2.zero, Vec2.make(1920, 960))
 *
 * export class Boat extends Node.Service<Boat>()("Boat", {
 *   make: Effect.gen(function*() {
 *     const place = yield* Node2D.place({ x: 100, y: 240 })
 *     const camera = yield* Draw2D.Camera.add("Camera", { zoom: 1.5, limits: sea, smoothing: "200 millis", drag: 0.2 })
 *     yield* Node.connect(Seat.anyone.pressed(Pad.Tap), Effect.fn(function*() {
 *       const at = yield* Browser.pointer
 *       if (!at) return
 *       const { x, y } = yield* camera.screenToWorld(at)
 *       yield* place.update(pose => ({ ...pose, x, y }))
 *       yield* camera.snap
 *     }))
 *   })
 * }) {}
 * ```
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export class Camera extends Node.Service<Camera>()("Camera", {
  make: nodes.camera(optics2D)
}) {}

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
 * Say in which box this node and all below it are drawn, as it is seen from the node. While no camera shows that box, none
 * of them is asked what it draws, whatever they are and wherever they move in it.
 *
 * Without it that is decided for each node that moves, from the sizes of its circles, rectangles and pictures. A text and
 * what {@link paint} draws have no size to go by, so a node with one of those is asked in each frame until it has bounds.
 *
 * Give `"everywhere"` to what has to be drawn wherever it is.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Draw2D } from "arcadekit/browser"
 * import { Bounds2, Vec2 } from "arcadekit/math"
 *
 * export class SlimeView extends Node.Service<SlimeView>()("SlimeView", {
 *   make: Effect.gen(function*() {
 *     yield* Draw2D.bounds(Bounds2.make(Vec2.make(-40, -30), Vec2.make(40, 16)))
 *     yield* Draw2D.Circle.add("Body", { x: 0, y: 0, radius: 16, fill: "tomato" })
 *     yield* Draw2D.Text.add("Name", { value: "Slime", x: -20, y: -20, font: "12px sans-serif", fill: "white" })
 *   })
 * }) {}
 * ```
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const bounds: (box: Bounds2 | "everywhere") => Effect.Effect<void, never, Node.Making | Node.OnPage | Renderer2D> = nodes.bounds

/**
 * Know whether the picture that this node is in shows some of a box, as it is seen from the node. `now` is true or false,
 * and `entered` and `left` are heard at the first tick after a frame that changed it. It is false before the first frame.
 * A node that is hidden or see-through counts as if it were not.
 *
 * It belongs to the page, so it is for what a player sees: rest an animation, stop particles, or point to a goal that is
 * not in view. A game cannot ask, because each player looks at something else. There, use {@link Node.active} with
 * `Spatial2D.within`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Draw2D } from "arcadekit/browser"
 * import { Bounds2, Vec2 } from "arcadekit/math"
 *
 * export class TorchView extends Node.Service<TorchView>()("TorchView", {
 *   make: Effect.gen(function*() {
 *     const screen = yield* Draw2D.onScreen(Bounds2.make(Vec2.make(-40, -90), Vec2.make(40, 10)))
 *     // The sparks stand still while nobody sees them.
 *     yield* Node.active(screen.now)
 *     yield* Draw2D.Particles.add("Sparks", { capacity: 60, rate: 30, lifetime: [300, 900], speed: [20, 60], size: [1, 3], colors: [0xffaa33] })
 *   })
 * }) {}
 * ```
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const onScreen: (box: Bounds2) => Effect.Effect<Renderer.OnScreen, never, Node.Making | Node.OnPage | Renderer2D> = nodes.onScreen

/**
 * Make what this node and those below it draw a picture of its own in this part of the surface, for a split screen or a map.
 * Its camera has its `limits` and `drag` for that part, and nothing is seen outside of it. Without a camera it is drawn from
 * the corner of its part.
 *
 * What is drawn in space is not in it, and goes on filling the surface.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Draw2D } from "arcadekit/browser"
 * import { Bounds2, Vec2 } from "arcadekit/math"
 *
 * const sea = Bounds2.make(Vec2.zero, Vec2.make(1920, 960))
 *
 * export class SeaMap extends Node.Service<SeaMap>()("SeaMap", {
 *   make: Effect.gen(function*() {
 *     yield* Draw2D.viewport({ x: 730, y: 360, width: 220, height: 110 })
 *     yield* Draw2D.Rect.add("Water", { x: 0, y: 0, width: 1920, height: 960, fill: "steelblue" })
 *     yield* Draw2D.Camera.add("Camera", { limits: sea, zoom: "fit" })
 *   })
 * }) {}
 * ```
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const viewport = viewports(Renderer2D)

/**
 * Say how this node is drawn, with everything below it: whether it is seen, how much of it, and how large it is. What
 * `opacity` and `scale` say multiplies with that of what is around the node. Each shape is faded by itself, so two of them
 * that lie over each other show both.
 *
 * It is about what is drawn and nothing else. A hidden node goes on, and a camera below it still looks. A body keeps its
 * shape however large it is drawn, and a control keeps its room. A world in space is not changed.
 *
 * What is below a scaled node is where it is drawn, and `Node2D.pose` says so on a page. Its angle is the way in which its
 * x axis points, so what a mirrored fighter throws flies the other way. A camera below it goes there too. It keeps its
 * `zoom`, and is not turned over. Particles are born there and keep their own size. Give the scale to a `Node.box` around
 * the picture alone when the rest should stay as it is.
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
 *     yield* Node.process(Effect.flatMap(Node.delta, dt => left.update(n => Math.max(0, n - 1.2 * dt))))
 *     yield* Draw2D.item({ opacity: left.get })
 *     yield* Draw2D.Rect.add("Back", { x: 0, y: 0, width: 120, height: 24, fill: "#223", radius: 6 })
 *     yield* Draw2D.Text.add("Text", { x: 8, y: 16, value: "Jump with Space", font: "12px sans-serif", fill: "white" })
 *   })
 * }) {}
 *
 * class Hero extends Node.Service<Hero>()("Hero", {
 *   make: Effect.gen(function*() {
 *     const squash = yield* Node.state(0.4)
 *     yield* Node.process(Effect.flatMap(Node.delta, dt => squash.update(n => n * 0.001 ** dt)))
 *     return { squash: squash.get }
 *   })
 * }) {}
 *
 * export class HeroView extends Node.Service<HeroView>()("HeroView", {
 *   make: Effect.fn(function*(hero: Node.Observed<typeof Hero>) {
 *     // As much wider as it is lower, and its feet stay on the ground.
 *     const scale = Effect.map(Node.between(hero.squash), n => ({ x: 1 + n, y: 1 / (1 + n) }))
 *     yield* Node.box("Picture", Draw2D.item({ scale, pivot: { x: 0, y: 16 } }),
 *       Draw2D.Rect.add("Body", { x: -8, y: -16, width: 16, height: 32, fill: "tomato" }))
 *   })
 * }) {}
 * ```
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const item = ({ scale, pivot, ...seen }: Props<Item>): Effect.Effect<void, never, Node.Making | Node.OnPage | Renderer2D> => {
  const own = Object.keys(seen).length > 0 ? faded(seen) : Effect.void
  // Whether it has a scale never changes, so a renderer keeps its objects while the scale comes and goes.
  return scale === undefined ? own : Effect.andThen(own, scaled({ scale, ...pivot !== undefined && { pivot } }))
}
const faded = nodes.item<Seen>(opacityOf, ({ draw }) => draw.fade), scaled = scales(Renderer2D)
