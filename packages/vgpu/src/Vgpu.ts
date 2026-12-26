import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import type * as V from "vgpu"
import { type Node as Nodes, Node2D } from "arcadekit"
import { Camera2D, Viewport } from "arcadekit/camera"
import { Draw2D, Renderer } from "arcadekit/browser"
import { open } from "./device.js"
import { draw, group, type Draw, type Node, type Sprite } from "./nodes.js"
import { is } from "./pictures.js"
import { sharing } from "./shared.js"

export type { Draw, Node, Rect, Circle, Sprite, Instance, Bindings, FrameContext, Placed } from "./nodes.js"
export type { Color, Image, Text } from "./pictures.js"
export { resource, type Resource, type Use } from "./resources.js"

export interface Settings extends Renderer.Resolution {
  readonly init?: V.InitOptions
  /**
   * Pixel format of the canvas. Defaults to the one the browser prefers. With `"rgba16float"`, an effect or a custom
   * draw keeps the values that 8 bits would round or clamp.
   */
  readonly format?: GPUTextureFormat
  /**
   * The color space of what is drawn. Defaults to `"srgb"`. Fills, tints, the background and the output of a shader are
   * numbers in this space. Images are converted to it, so they keep their colors.
   */
  readonly colorSpace?: PredefinedColorSpace
  /**
   * How the page blends the canvas. Defaults to an opaque background. Set `"premultiplied"` without a `background` to
   * let the page show through wherever nothing is drawn, or `"opaque"` to ignore alpha.
   */
  readonly alphaMode?: GPUCanvasAlphaMode
  readonly background?: number
  /** Smooth the edges of everything. It is off unless this says otherwise. */
  readonly antialias?: boolean
  readonly scaleMode?: "nearest" | "linear"
  readonly onError?: V.GpuErrorListener
  /**
   * Called before each frame of a canvas, with its live WebGPU context. `gpu` is the same for every canvas of this
   * builder, and a new one after the device is lost. What you create on it stays when the canvas goes, so use `resource`
   * for what should go with its canvas. What every `h.frame` draws is in `h.gpuCost`, and what this submits itself is
   * not.
   */
  readonly beforeRender?: (gpu: V.Gpu, surface: V.Surface) => void
}

interface Builder extends Renderer.Builder<Draw, Node, Node2D.Pose> {
  /** Draws the nodes of `Draw2D`, and what nodes {@link paint}, with these settings. */
  readonly layer: Layer.Layer<Draw2D.Renderer2D | Vgpu2D>
}

interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}
/** What a canvas draws, in the shapes of this adapter. */
const plane: Draw2D.Vocabulary<Node> = {
  circle: (key, props) => draw.circle(key, props),
  rect: (key, { fill, ...box }) => draw.rect(key, { ...upright(box), fill }),
  text: (key, props) => ({ _tag: "Text", key, props }),
  image: (key, { image, ...box }) => picture(key, image, upright(box)),
  sprite: (key, { image, region, ...box }) => picture(key, image, { ...upright(box), frame: region }),
  quads: (key, { image, ...props }) => image && !here(image) ? group(key, {}, [])
    : { _tag: "Batch", key, image: image ?? null, ...props },
  fade: (_, alpha, shape) => ({ ...shape, props: { ...(shape as Extract<Node, { readonly props: unknown }>).props, alpha } }) as Node
}
/** A canvas draws one with a width below zero to the left, and does not mirror it. */
const upright = ({ x, y, width, height }: Box): Box =>
  ({ x: Math.min(x, x + width), y: Math.min(y, y + height), width: Math.abs(width), height: Math.abs(height) })
/** Whether it has loaded. A canvas draws nothing before that either. */
function here(image: CanvasImageSource): image is Exclude<CanvasImageSource, SVGImageElement> {
  if (is("SVGImageElement", image)) throw new TypeError("WebGPU cannot draw an SVG <image>. Use an <img> or an ImageBitmap")
  if (is("HTMLImageElement", image)) return image.complete
  return !is("HTMLVideoElement", image) || image.readyState >= image.HAVE_CURRENT_DATA
}
const picture = (key: string, image: CanvasImageSource, props: Sprite): Node =>
  here(image) ? { _tag: "Sprite", key, image, props } : group(key, {}, [])

/**
 * Create WebGPU builders with shared settings. Select antialiasing, texture filtering and the background for each new surface.
 *
 * All views made with one builder share a device while a game runs, with its pipelines, resources and uploaded images.
 * Call this once per game.
 *
 * @example
 * ```ts
 * import { Vgpu } from "@arcadekit/vgpu"
 *
 * export const renderer = Vgpu.configure({ antialias: true })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function configure(settings: Settings = {}): Builder {
  const shared = sharing(settings)
  const adapter: Renderer.Adapter<Draw, Node, Renderer.Unavailable, Node2D.Pose> = {
    draw,
    nodes: { space: Node2D.space },
    open: (canvas, size, fade, host) => open(canvas, size, fade, settings, shared(host))
  }
  const stage: Renderer.Stage<Node, Node2D.Pose> = {
    space: Node2D.space,
    place: group,
    // It stays upright, whatever carries it. The next camera to take over keeps what this one drew.
    camera: (_, { zoom = 1 }: { readonly zoom?: number }, { x, y }, nodes, [width, height]) => {
      const { matrix } = Camera2D.make({ center: { x, y }, viewport: Viewport.make(width, height), zoom })
      return [group("camera", { x: matrix[6], y: matrix[7], scale: zoom }, nodes)]
    },
    layer: (key, nodes) => group(key, {}, nodes)
  }
  return {
    ...Renderer.define(adapter),
    layer: Layer.mergeAll(
      Layer.succeed(Draw2D.Renderer2D, { draw: plane as Draw2D.Vocabulary<unknown>, stage, open: adapter.open }),
      Layer.succeed(Vgpu2D, { draw, stage, open: adapter.open })
    )
  }
}

/** There for nodes that {@link paint}, which no other renderer can show. */
export class Vgpu2D extends Context.Service<Vgpu2D, Renderer.Drawer<Node, Node2D.Pose> & {
  readonly draw: Draw
}>()("@arcadekit/vgpu/Vgpu2D") {}

const defaults = configure()
/**
 * Say how one class of nodes looks. A view with a `size` has a canvas of its own, which the page shows. Any other one is
 * drawn on the canvas of such a view, with `h.nodes`. Such a view draws at `h.pose` itself.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node2D } from "arcadekit"
 * import { Vgpu } from "@arcadekit/vgpu"
 *
 * class Buoy extends Node.Service<Buoy>()("Buoy", {
 *   make: () => Node2D.place({ x: 90, y: 100 })
 * }) {}
 * class Bay extends Node.Service<Bay>()("Bay", {
 *   make: Effect.fnUntraced(function*() {
 *     yield* Buoy.add("Buoy")
 *   })
 * }) {}
 *
 * const BuoyView = Vgpu.node(Buoy, h => h.circle("float", { x: h.pose.x, y: h.pose.y, radius: 12, fill: 0xeb796f }))
 * export const BayView = Vgpu.node(Bay, { size: [320, 180] }, h => h.nodes(BuoyView))
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const node: Builder["node"] = defaults.node

/**
 * Draws the nodes of `Draw2D` with WebGPU. Provide it to the program that runs the page. `Vgpu.configure` gives one with
 * other settings, such as smooth edges or a background, which is black here.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node2D } from "arcadekit"
 * import { Browser, Draw2D } from "arcadekit/browser"
 * import { Vgpu } from "@arcadekit/vgpu"
 *
 * class Buoy extends Node.Service<Buoy>()("Buoy", {
 *   make: Effect.fnUntraced(function*() {
 *     yield* Node2D.place({ x: 90, y: 100 })
 *     yield* Draw2D.Circle.add("Float", { x: 0, y: 0, radius: 12, fill: "tomato" })
 *   })
 * }) {}
 *
 * export const program = Browser.run(Draw2D.surface(Buoy, { size: [320, 180] }), document.body).pipe(
 *   Effect.provide(Vgpu.layer), Effect.scoped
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
 * Draw something for this node by hand, behind what is below it. It runs before each displayed frame, so one node can
 * draw thousands of equal things with `h.batch`.
 *
 * Rectangles, circles, sprites and batches are drawn where the node is. `h.effect` and `h.draw` cover the whole surface,
 * and their bindings can be a function that gets the place of the node.
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const paint = <R = never>(
  view: (h: Painting) => Renderer.Content<Node> | Effect.Effect<Renderer.Content<Node>, never, R>
): Effect.Effect<void, never, Nodes.Making | Nodes.OnPage | Vgpu2D | Nodes.Deferred<R>> =>
  Renderer.nodes(Vgpu2D).paint(({ draw }) => draw)(view)
