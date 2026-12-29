import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as P from "pixi.js"
import { HTMLSource } from "pixi.js/html-source"
import { type Node as Nodes, Node2D } from "arcadekit"
import type { Asset } from "arcadekit/assets"
import { Draw2D, Renderer, Retained, WebGL } from "arcadekit/browser"
import type { Mat3 } from "arcadekit/math"
import type { Particles } from "arcadekit/particles"

export interface Settings extends WebGL.Options {
  /** Sampling for asset bitmaps. Native textures keep their own settings. */
  readonly scaleMode?: "nearest" | "linear"
  /** Runs after reconciliation and before presentation. Native handles belong to this mount. */
  readonly beforeRender?: (stage: P.Container, renderer: P.WebGLRenderer) => void
}

export interface Transform {
  readonly x?: number
  readonly y?: number
  readonly scale?: number | readonly [number, number]
  readonly rotation?: number
  readonly alpha?: number
  readonly visible?: boolean
  readonly tint?: number
  readonly blendMode?: P.BLEND_MODES
}

/** What the browser can paint is uploaded once. A canvas or a video can change, so it is uploaded before each frame. */
export type Image = Asset.Texture | Exclude<CanvasImageSource, SVGImageElement> | P.Texture
/** A CSS colour, or a number such as `0xff8800`. */
export type Color = number | string
export interface Sprite extends Transform {
  readonly anchor?: number | readonly [number, number]
  readonly width?: number
  readonly height?: number
  readonly frame?: readonly [x: number, y: number, width: number, height: number]
}
export interface Rect extends Transform {
  readonly width: number
  readonly height: number
  /** Rounds the corners, up to half of the shorter side. */
  readonly radius?: number
  readonly fill: Color
  /** A line inside the edge. The fill ends where it begins. */
  readonly stroke?: { readonly color: Color; readonly width: number }
}
export interface Circle extends Transform {
  readonly radius: number
  readonly fill: Color
}
export interface Text extends Transform {
  /** A CSS font such as `"bold 12px serif"`, in place of a size and a family. */
  readonly font?: string
  readonly fontSize?: number
  readonly fontFamily?: string
  readonly fill?: Color
  /** Which part of the text is at its place. `"baseline"` is where the pen starts, as on a canvas. */
  readonly anchor?: number | readonly [number, number] | "baseline"
}

type Write = (particle: P.Particle, index: number) => void
export type Node = { readonly key: string } & (
  | {
    readonly _tag: "Container"; readonly props: Transform; readonly children: readonly Node[]
    /** Where it is, when a turn and a scale cannot say it. */
    readonly matrix?: Mat3.Mat3
    /** Only what lies in it is shown. */
    readonly clip?: Box
  }
  | { readonly _tag: "Rect"; readonly props: Rect }
  | { readonly _tag: "Circle"; readonly props: Circle }
  | { readonly _tag: "Text"; readonly props: Text; readonly value: string }
  | { readonly _tag: "Sprite"; readonly props: Sprite; readonly image: Image }
  | { readonly _tag: "Batch"; readonly props: Transform; readonly image: Image; readonly count: number; readonly write: Write }
  /** An element that is in the canvas. */
  | { readonly _tag: "Element"; readonly props: Sprite; readonly element: HTMLElement }
)

export interface Draw {
  readonly rect: (key: string, props: Rect) => Node
  readonly circle: (key: string, props: Circle) => Node
  readonly text: (key: string, value: string, props?: Text) => Node
  readonly sprite: (key: string, image: Image, props?: Sprite) => Node
  readonly container: {
    (key: string, ...children: readonly Node[]): Node
    (key: string, props: Transform, ...children: readonly Node[]): Node
  }
  /** Reuse native particles by index. Write all changing fields each frame. */
  readonly batch: (key: string, image: Image, count: number, write: Write, props?: Transform) => Node
}

const draw: Draw = {
  rect: (key, props) => ({ _tag: "Rect", key, props }),
  circle: (key, props) => ({ _tag: "Circle", key, props }),
  text: (key, value, props = {}) => ({ _tag: "Text", key, value, props }),
  sprite: (key, image, props = {}) => ({ _tag: "Sprite", key, image, props }),
  container(key, first: Transform | Node = {}, ...rest: Node[]) {
    const [props, children] = "_tag" in first ? [{}, [first, ...rest]] : [first, rest]
    return { _tag: "Container", key, props, children }
  },
  batch(key, image, count, write, props = {}) {
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError("Invalid particle count")
    return { _tag: "Batch", key, image, count, write, props }
  }
}

function vector(target: P.ObservablePoint, value: number | readonly [number, number]) {
  if (typeof value === "number") target.set(value)
  else target.set(value[0], value[1])
}

function transform(object: P.Container, props: Transform) {
  object.position.set(props.x ?? 0, props.y ?? 0)
  vector(object.scale, props.scale ?? 1)
  object.rotation = props.rotation ?? 0
  object.alpha = props.alpha ?? 1
  object.visible = props.visible ?? true
  object.tint = props.tint ?? 0xffffff
  object.blendMode = props.blendMode ?? "normal"
}

function insert(parent: P.Container, child: P.Container, index: number) {
  if (parent.children[index] !== child) parent.addChildAt(child, index)
}

interface Elements {
  readonly HTMLCanvasElement: HTMLCanvasElement
  readonly HTMLImageElement: HTMLImageElement
  readonly HTMLVideoElement: HTMLVideoElement
  readonly OffscreenCanvas: OffscreenCanvas
  readonly SVGImageElement: SVGImageElement
}
/** Whether it is one of these. A test without a browser has none of them. */
function is<K extends keyof Elements>(kind: K, image: unknown): image is Elements[K] {
  const type = (globalThis as unknown as Partial<Record<K, new() => Elements[K]>>)[kind]
  return type !== undefined && image instanceof type
}
/** Whether its picture can change while it stays the same object. */
const changes = (image: Image) =>
  is("HTMLCanvasElement", image) || is("HTMLVideoElement", image) || is("OffscreenCanvas", image)

function textures(scaleMode: "nearest" | "linear") {
  const live = new Map<Exclude<Image, P.Texture>, { texture: P.Texture; refs: number }>()
  const acquire = (image: Image) => {
    if (image instanceof P.Texture) return { texture: image, release() {} }
    let slot = live.get(image)
    if (!slot) {
      const source = new P.ImageSource({ resource: image as P.ImageResource, scaleMode })
      slot = { texture: new P.Texture({ source }), refs: 0 }
      live.set(image, slot)
    }
    slot.refs++
    return {
      texture: slot.texture,
      release() {
        if (--slot.refs === 0) {
          live.delete(image)
          // Retire our GPU wrapper. Only the asset store can close the bitmap.
          slot.texture.destroy(true)
        }
      }
    }
  }
  return {
    acquire,
    refresh() { for (const [image, { texture }] of live) if (changes(image)) texture.source.update() }
  }
}

interface Font extends Required<Pick<P.TextStyleOptions, "fontStyle" | "fontVariant" | "fontWeight">> {
  readonly fontSize: number
  readonly fontFamily: string
}
const plain = { fontStyle: "normal", fontVariant: "normal", fontWeight: "normal" } as const
const fonts = new Map<string, Font>()
let reader: { readonly ctx: CanvasRenderingContext2D; readonly style: CSSStyleDeclaration } | undefined

/** The parts of a CSS font. A canvas reads it first, so what a canvas makes of it is what is drawn. */
function fontOf(css: string): Font {
  let font = fonts.get(css)
  if (!font) {
    const { ctx, style } = reader ??= {
      ctx: document.createElement("canvas").getContext("2d")!, style: document.createElement("span").style
    }
    ctx.font = "10px sans-serif"
    ctx.font = css
    style.font = ctx.font
    font = {
      fontStyle: style.fontStyle as P.TextStyleFontStyle, fontVariant: style.fontVariant as P.TextStyleFontVariant,
      fontWeight: style.fontWeight as P.TextStyleFontWeight, fontSize: parseFloat(style.fontSize), fontFamily: style.fontFamily
    }
    fonts.set(css, font)
  }
  return font
}

/** The most pixels one side of something is made for, however far a camera zooms in. */
const widest = 2048
const within = (step: number, side: number) => Math.min(step, Math.max(1, widest / side))

/** How large everything in a container is drawn. */
function scaleOf(object: P.Container, known: Map<P.Container, number>): number {
  let scale = known.get(object)
  if (scale === undefined) {
    scale = Math.max(Math.abs(object.scale.x), Math.abs(object.scale.y)) * (object.parent ? scaleOf(object.parent, known) : 1)
    known.set(object, scale)
  }
  return scale
}

/** The next power of two, so what follows a zoom is only made again each time that doubles or halves. */
const stepOf = (scale: number) => scale > 0 && Number.isFinite(scale) ? 2 ** Math.ceil(Math.log2(scale)) : 1

/** Whether this browser gives WebGL the picture of an element that is in its canvas. */
const drawsElements = typeof WebGL2RenderingContext !== "undefined" &&
  "texElementSubImage2D" in WebGL2RenderingContext.prototype && "updateElementGeometry" in HTMLCanvasElement.prototype

/** The picture of an element, with as many pixels as it is seen at. Pixi makes one for each CSS pixel. */
class Shown extends HTMLSource {
  sharp = 1
  constructor(resource: HTMLElement) {
    // The page has made the canvas ready, and says where the element is.
    super({ resource, autoLayout: false, alphaMode: "premultiply-alpha-on-upload" })
  }
  override get resourceWidth() { return Math.max(1, Math.ceil((this.resource as HTMLElement).offsetWidth * (this.sharp ?? 1))) }
  override get resourceHeight() { return Math.max(1, Math.ceil((this.resource as HTMLElement).offsetHeight * (this.sharp ?? 1))) }
}

/** What Pixi makes for one size: the corners of a circle, and the pixels of a text. */
interface Sized {
  readonly object: P.Container
  readonly fit: (step: number, resolution: number) => void
}

type Shape = Extract<Node, { readonly _tag: "Rect" | "Circle" }>
function same(a: Shape, b: Shape) {
  if (a.props.radius !== b.props.radius || a.props.fill !== b.props.fill) return false
  return a._tag === "Circle" || (b._tag === "Rect" && a.props.width === b.props.width && a.props.height === b.props.height
    && a.props.stroke?.color === b.props.stroke?.color && a.props.stroke?.width === b.props.stroke?.width)
}

/** Draw a rectangle that is seen `size` times as large as it is. */
function box(shape: P.Graphics, { width, height, radius = 0, fill, stroke }: Rect, size: number) {
  const half = Math.min(width, height) / 2, round = Math.min(Math.max(0, radius), half), line = Math.min(Math.max(0, stroke?.width ?? 0), half)
  const trace = (inset: number) => {
    const r = Math.max(0, round - inset), right = width - inset, bottom = height - inset
    if (r === 0) return shape.rect(inset, inset, right - inset, bottom - inset)
    // Pixi gives a curve as many corners as its radius asks for, and cuts a hole without looking at how large it is drawn.
    const steps = Math.ceil(3 * Math.sqrt(r * size)), points: number[] = []
    for (const [quarter, [x, y]] of [[right - r, bottom - r], [inset + r, bottom - r], [inset + r, inset + r], [right - r, inset + r]].entries()) {
      for (let i = 0; i <= steps; i++) {
        const angle = (quarter + i / steps) * Math.PI / 2
        points.push(x! + r * Math.cos(angle), y! + r * Math.sin(angle))
      }
    }
    return shape.poly(points)
  }
  // The fill goes on for half a pixel under the line, so that nothing shines through between them.
  const under = Math.min(line, 0.5 / size)
  if (half > line - under) trace(line - under).fill(fill)
  if (!stroke || line === 0) return
  trace(0).fill(stroke.color)
  if (line < half) trace(line).cut()
}

function item(node: Node, acquire: ReturnType<typeof textures>["acquire"], sized: Set<Sized>): Retained.Item<Node, P.Container> {
  let object: P.Container
  let release: (() => void) | undefined
  let compatible: ((next: Node) => boolean) | undefined
  let update: Retained.Item<Node, P.Container>["update"] | undefined
  let fit: Sized["fit"] | undefined
  switch (node._tag) {
    case "Container": {
      const group = new P.Container()
      let mask: P.Graphics | undefined
      object = group
      update = (next, previous) => {
        if (next._tag === "Container" && next.matrix) {
          const [a, b, , c, d, , x, y] = next.matrix
          group.setFromMatrix(new P.Matrix(a, b, c, d, x, y))
        }
        const clip = next._tag === "Container" ? next.clip : undefined, before = previous?._tag === "Container" ? previous.clip : undefined
        if (!clip) {
          group.mask = null
          mask?.destroy()
          mask = undefined
          return
        }
        if (!mask) {
          mask = new P.Graphics()
          // It moves with the group. The children are put before it, one by one.
          group.addChild(mask)
          group.mask = mask
        }
        if (before && before.x === clip.x && before.y === clip.y && before.width === clip.width && before.height === clip.height) return
        mask.clear().rect(clip.x, clip.y, clip.width, clip.height).fill(0xffffff)
      }
      release = () => mask?.destroy()
      break
    }
    case "Rect":
    case "Circle": {
      const shape = new P.Graphics()
      let now = node, made: typeof node | undefined, size = 1
      object = shape
      update = next => { if (next._tag === node._tag) now = next as typeof node }
      fit = step => {
        const { radius = 0 } = now.props, fine = radius > 0 || now._tag === "Rect" && now.props.stroke !== undefined
        const next = fine ? within(step, radius) : 1
        if (made && same(made, now) && next === size) return
        made = now
        size = next
        shape.clear()
        // Pixi gives a curve as many corners as its radius asks for, so it is built at about the size it is seen at.
        if (now._tag === "Circle") shape.scaleTransform(1 / size).circle(0, 0, now.props.radius * size).fill(now.props.fill)
        else box(shape, now.props, size)
      }
      break
    }
    case "Text": {
      const label = new P.Text()
      let sharp: number | undefined
      object = label
      update = next => {
        if (next._tag !== "Text") return
        const { font, fontFamily = "sans-serif", fontSize = 16, fill = 0xffffff, anchor = 0 } = next.props
        const { style } = label
        label.text = next.value
        Object.assign(style, font === undefined ? { ...plain, fontFamily, fontSize } : fontOf(font))
        style.fill = fill
        if (anchor === "baseline") {
          // Letters may reach out of the box Pixi measures for them, which a canvas does not cut off.
          style.padding = style.fontSize / 2
          label.anchor.set(0)
          label.pivot.y = P.CanvasTextMetrics.measureText(" ", style).fontProperties.ascent
        } else {
          style.padding = 0
          vector(label.anchor, anchor)
          label.pivot.y = 0
        }
      }
      fit = (step, resolution) => {
        const { width, height } = label.bounds, side = Math.max(width, height, 1) + 2 * label.style.padding
        // Without one, Pixi takes that of the renderer.
        const next = step === 1 ? undefined : resolution * within(step, side * resolution)
        if (next === sharp) return
        sharp = next
        label.resolution = next ?? null as never
      }
      break
    }
    case "Sprite": {
      const resource = acquire(node.image)
      const sprite = new P.Sprite(resource.texture)
      let crop: P.Texture | undefined
      object = sprite
      compatible = next => next._tag === "Sprite" && next.image === node.image
      update = (next, prev) => {
        if (next._tag !== "Sprite") return
        const { frame, anchor = 0, width, height } = next.props
        const old = prev?._tag === "Sprite" ? prev.props.frame : undefined
        if (frame ? frame.some((n, i) => n !== old?.[i]) : old) {
          const prior = crop
          crop = frame ? new P.Texture({ source: resource.texture.source, frame: new P.Rectangle(...frame) }) : undefined
          sprite.texture = crop ?? resource.texture
          prior?.destroy(false)
        }
        // Setting a new texture can reapply a width or height from an earlier frame.
        if (old !== frame) vector(sprite.scale, next.props.scale ?? 1)
        vector(sprite.anchor, anchor)
        if (width !== undefined) sprite.width = width
        if (height !== undefined) sprite.height = height
      }
      release = () => { crop?.destroy(false); resource.release() }
      break
    }
    case "Element": {
      const { element } = node, source = new Shown(element), texture = new P.Texture({ source }), sprite = new P.Sprite(texture)
      object = sprite
      compatible = next => next._tag === "Element" && next.element === element
      update = next => {
        if (next._tag !== "Element") return
        sprite.width = next.props.width!
        sprite.height = next.props.height!
      }
      fit = (_, resolution) => {
        // The scale of the sprite itself only says how many pixels its picture has.
        const step = stepOf(sprite.parent ? scaleOf(sprite.parent, new Map()) : 1), { offsetWidth, offsetHeight } = element
        const next = within(step * resolution, Math.max(offsetWidth, offsetHeight, 1))
        if (next === source.sharp) return
        source.sharp = next
        const { width, height } = sprite
        source.update()
        sprite.width = width
        sprite.height = height
      }
      release = () => texture.destroy(true)
      break
    }
    case "Batch": {
      const resource = acquire(node.image)
      const particles = new P.ParticleContainer<P.Particle>({
        texture: resource.texture,
        dynamicProperties: { position: true, vertex: true, rotation: true, color: true }
      })
      object = particles
      compatible = next => next._tag === "Batch" && next.image === node.image
      update = next => {
        if (next._tag !== "Batch") return
        const list = particles.particleChildren
        if (list.length > next.count) particles.removeParticles(next.count)
        while (list.length < next.count) particles.addParticle(new P.Particle(resource.texture))
        for (let i = 0; i < list.length; i++) next.write(list[i]!, i)
      }
      release = resource.release
      break
    }
  }
  object.label = node.key
  const own = fit && { object, fit }
  if (own) sized.add(own)
  return {
    object, ...(compatible && { compatible }),
    update(next, previous) {
      transform(object, next.props)
      update?.(next, previous)
    },
    destroy() {
      if (own) sized.delete(own)
      object.destroy()
      release?.()
    }
  }
}

interface Configured {
  /** Draws the nodes of `Draw2D`, and what nodes {@link paint}, with these settings. */
  readonly layer: Layer.Layer<Draw2D.Renderer2D | Pixi2D>
}

interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}
/** What a canvas draws, in the shapes of Pixi. */
const plane: Draw2D.Vocabulary<Node> = {
  circle: (key, props) => draw.circle(key, props),
  rect: (key, props) => draw.rect(key, { ...props, ...upright(props) }),
  // It has one line on a canvas, so a line break is a space.
  text: (key, { value, ...props }) => draw.text(key, value.replace(/[\t\n\f\r]/g, " "), { ...props, anchor: "baseline" }),
  image: (key, { image, ...box }) => picture(key, image, upright(box)),
  sprite: (key, { image, region, ...box }) => picture(key, image, { ...upright(box), frame: region }),
  quads(key, { image, blend, count, write }) {
    if (image && !here(image)) return draw.container(key)
    return draw.batch(key, image ?? P.Texture.WHITE, count, (particle, i) => {
      write(quad, i)
      const { width, height } = particle.texture
      particle.x = quad.x + quad.width / 2
      particle.y = quad.y + quad.height / 2
      particle.anchorX = particle.anchorY = 0.5
      particle.scaleX = quad.width / width
      particle.scaleY = quad.height / height
      particle.rotation = quad.rotation
      particle.tint = quad.tint
      particle.alpha = quad.alpha
    }, { blendMode: blend })
  },
  clip: (key, box, children) => ({ _tag: "Container", key, props: {}, clip: upright(box), children }),
  transform: (key, matrix, children) => ({ _tag: "Container", key, props: {}, matrix, children }),
  // The object of a shape stays the same when it begins to fade.
  fade: (_, opacity, shape) => ({ ...shape, props: { ...shape.props, alpha: opacity * (shape.props.alpha ?? 1) } }) as Node,
  ...drawsElements && { element: (key: string, { element, ...box }: Draw2D.ElementShape): Node => ({ _tag: "Element", key, element, props: box }) }
}
const quad: Particles.Quad = { x: 0, y: 0, width: 0, height: 0, rotation: 0, tint: 0, alpha: 0 }
/** A canvas draws one with a width below zero to the left, and does not mirror it. */
const upright = ({ x, y, width, height }: Box): Box =>
  ({ x: Math.min(x, x + width), y: Math.min(y, y + height), width: Math.abs(width), height: Math.abs(height) })
/** Whether it has loaded. A canvas draws nothing before that either. */
function here(image: CanvasImageSource): image is Exclude<CanvasImageSource, SVGImageElement> {
  if (is("SVGImageElement", image)) throw new TypeError("PixiJS cannot draw an SVG <image>. Use an <img> or an ImageBitmap")
  if (is("HTMLImageElement", image)) return image.complete
  return !is("HTMLVideoElement", image) || image.readyState >= image.HAVE_CURRENT_DATA
}
const picture = (key: string, image: CanvasImageSource, props: Sprite): Node =>
  here(image) ? draw.sprite(key, image, props) : draw.container(key)

/**
 * Draw with other settings than those of {@link layer}. Use nearest-neighbour sampling to keep pixel art sharp when scaling bitmaps.
 *
 * @example
 * ```ts
 * import { Pixi } from "@arcadekit/pixi"
 *
 * export const renderer = Pixi.configure({ scaleMode: "nearest" })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function configure(settings: Settings = {}): Configured {
  const opaque = settings.background !== undefined
  const open: Renderer.Drawer<Node, Node2D.Pose>["open"] = (canvas, size, fade) => WebGL.open<Node>("PixiJS", canvas, size, fade, settings, async ratio => {
    const renderer = new P.WebGLRenderer()
    function close() {
      // Pixi normally forces context loss on destroy. The host borrows the caller's
      // canvas and needs a live context for the next mount, including after failure.
      delete renderer.context.extensions.loseContext
      renderer.destroy(false)
    }
    try {
      await renderer.init({
        canvas, width: size[0], height: size[1], resolution: ratio,
        // Without a background it shows what is behind it, such as a world that another renderer draws.
        background: settings.background ?? 0, backgroundAlpha: opaque ? 1 : 0, antialias: settings.antialias ?? false,
        preserveDrawingBuffer: settings.preserveDrawingBuffer ?? false
      })
    } catch (cause) {
      try { close() } catch { /* Only some systems may have initialized. */ }
      throw cause
    }
    const stage = new P.Container()
    const { acquire, refresh } = textures(settings.scaleMode ?? "linear")
    const sized = new Set<Sized>()
    const tree = Retained.tree<Node, P.Container>(stage, node => item(node, acquire, sized), insert)
    return {
      setRatio: (next, [width, height]) => renderer.resize(width, height, next),
      resize: ([width, height]) => renderer.resize(width, height),
      present(nodes) {
        tree.update(nodes)
        refresh()
        const known = new Map<P.Container, number>()
        for (const { object, fit } of sized) fit(stepOf(scaleOf(object, known)), renderer.resolution)
        settings.beforeRender?.(stage, renderer)
        renderer.render(stage)
      },
      reset: tree.destroy,
      destroy() {
        tree.destroy()
        stage.destroy()
        close()
      }
    }
  })
  const stage: Renderer.Stage<Node, Node2D.Pose> = {
    space: Node2D.space,
    place: (key, { x, y, angle }, nodes) => draw.container(key, { x, y, rotation: angle }, ...nodes),
    // The next camera to take over keeps the objects of this one.
    camera: (_, { placed: { x, y, angle, scale } }: Renderer.View2D, __, nodes) =>
      [draw.container("camera", { x, y, rotation: angle, scale }, ...nodes)],
    layer: (key, nodes) => draw.container(key, ...nodes)
  }
  const drawer = { stage, open, opaque }
  return {
    layer: Layer.mergeAll(
      Layer.succeed(Draw2D.Renderer2D, { draw: plane as Draw2D.Vocabulary<unknown>, ...drawer }),
      Layer.succeed(Pixi2D, { draw, ...drawer })
    )
  }
}

/** There for nodes that {@link paint}, which no other renderer can show. */
export class Pixi2D extends Context.Service<Pixi2D, Renderer.Drawer<Node, Node2D.Pose> & {
  readonly draw: Draw
}>()("@arcadekit/pixi/Pixi2D") {}

const defaults = configure()
/**
 * Draws the nodes of `Draw2D` with PixiJS. Provide it to the program that runs the page. `Pixi.configure` gives one with
 * other settings, such as a background. There is none here, so the page or a world shows through.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node2D } from "arcadekit"
 * import { Browser, Draw2D } from "arcadekit/browser"
 * import { Pixi } from "@arcadekit/pixi"
 *
 * class Buoy extends Node.Service<Buoy>()("Buoy", {
 *   make: Effect.gen(function*() {
 *     yield* Node2D.place({ x: 90, y: 100 })
 *     yield* Draw2D.Circle.add("Float", { x: 0, y: 0, radius: 12, fill: "tomato" })
 *   })
 * }) {}
 *
 * export const program = Browser.run(Browser.surface(Buoy, { size: [320, 180] }), document.body).pipe(
 *   Effect.provide(Pixi.layer), Effect.scoped
 * )
 * ```
 *
 * @category Layers
 * @since 1.0.0-alpha.3
 */
export const layer = defaults.layer

/** What a node paints with. */
export interface Painting extends Draw, Renderer.Seen {}

/**
 * Draw something for this node by hand, where the node is and behind what is below it. It runs before each displayed
 * frame, so one node can draw thousands of equal things with `h.batch`. Objects are kept from frame to frame by their
 * key.
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const paint = <R = never>(
  view: (h: Painting) => Renderer.Content<Node> | Effect.Effect<Renderer.Content<Node>, never, R>
): Effect.Effect<void, never, Nodes.Making | Nodes.OnPage | Pixi2D | Nodes.Deferred<R>> =>
  Renderer.nodes(Pixi2D).paint(({ draw }) => draw)(view)
