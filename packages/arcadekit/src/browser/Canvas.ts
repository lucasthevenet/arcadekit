import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Camera2D from "../camera/Camera2D.js"
import * as Viewport from "../camera/Viewport.js"
import { drawsElements } from "../internal/canvas.js"
import type { Making } from "../internal/node/tree.js"
import type { Stage } from "../internal/page/drawing.js"
import { painting } from "../internal/page/scene.js"
import type { Deferred, OnPage } from "../Node.js"
import { quads } from "./quads.js"
import * as Sprites from "./sprites.js"
import * as Mat3 from "../math/Mat3.js"
import * as Vec2 from "../math/Vec2.js"
import * as Node2D from "../Node2D.js"
import { type ElementShape, Renderer2D } from "./Draw2D.js"
import * as Renderer from "./Renderer.js"
import { crossfade } from "./crossfade.js"

export interface Shape {
  readonly x: number
  readonly y: number
  readonly fill: string
}
export interface Circle extends Shape { readonly radius: number }
export interface Box { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface Rect extends Shape, Box {
  /** Rounds the corners, up to half of the shorter side. */
  readonly radius?: number
  /** A line inside the edge. The fill ends where it begins. */
  readonly stroke?: { readonly color: string; readonly width: number }
}
export interface Image extends Box { readonly image: CanvasImageSource }
export interface Text extends Shape { readonly value: string; readonly font: string }

export type { Sprite, Slice, Tilemap, BitmapText, Backdrop } from "./sprites.js"

export interface Batch {
  readonly image: CanvasImageSource
  readonly sprites: readonly Omit<Sprites.Sprite, "image">[]
}
export interface Path {
  readonly path: Path2D
  readonly fill: string
}

export interface Group {
  readonly transform?: Mat3.Mat3
  readonly mask?: Path2D
  /** Only what lies in it is shown. It needs no `Path2D`. */
  readonly clip?: Box
  readonly opacity?: number
  readonly filter?: string
  readonly blend?: GlobalCompositeOperation
  readonly smoothing?: boolean
}

export type Node =
  | { readonly _tag: "Paint"; readonly key: string; readonly paint: (ctx: CanvasRenderingContext2D) => void }
  | (Batch & { readonly _tag: "Batch"; readonly key: string })
  | (Path & { readonly _tag: "Path"; readonly key: string })
  | (Group & { readonly _tag: "Group"; readonly key: string; readonly children: readonly Node[] })
  | (Sprites.Sprite & { readonly _tag: "Sprite"; readonly key: string })
  | (Sprites.Slice & { readonly _tag: "NineSlice"; readonly key: string })
  | (Sprites.Tilemap & { readonly _tag: "Tilemap"; readonly key: string })
  | (Sprites.BitmapText & { readonly _tag: "BitmapText"; readonly key: string })
  | (Sprites.Backdrop & { readonly _tag: "Parallax"; readonly key: string })
  | { readonly _tag: "Camera"; readonly key: string; readonly camera: Camera2D.Camera; readonly children: readonly Node[] }
  | (Circle & { readonly _tag: "Circle"; readonly key: string })
  | (Rect & { readonly _tag: "Rect"; readonly key: string })
  | (Image & { readonly _tag: "Image"; readonly key: string })
  | (Text & { readonly _tag: "Text"; readonly key: string })
  | (ElementShape & { readonly _tag: "Element"; readonly key: string })

export interface Draw {
  /** Paint directly at this position in the display list. Canvas state is scoped to the callback. */
  readonly paint: (key: string, paint: (ctx: CanvasRenderingContext2D) => void) => Node
  readonly path: (key: string, props: Path) => Node
  readonly batch: (key: string, props: Batch) => Node
  readonly group: (key: string, props: Group, ...children: readonly Node[]) => Node
  readonly sprite: (key: string, props: Sprites.Sprite) => Node
  readonly nineSlice: (key: string, props: Sprites.Slice) => Node
  readonly tilemap: (key: string, props: Sprites.Tilemap) => Node
  readonly bitmapText: (key: string, props: Sprites.BitmapText) => Node
  readonly parallax: (key: string, props: Sprites.Backdrop) => Node
  readonly camera: (key: string, camera: Camera2D.Camera, ...children: readonly Node[]) => Node
  readonly circle: (key: string, props: Circle) => Node
  readonly rect: (key: string, props: Rect) => Node
  readonly image: (key: string, props: Image) => Node
  readonly text: (key: string, props: Text) => Node
}

export const draw: Draw = {
  paint: (key, paint) => ({ _tag: "Paint", key, paint }),
  path: (key, props) => ({ ...props, key, _tag: "Path" }),
  batch: (key, props) => ({ ...props, key, _tag: "Batch" }),
  group: (key, props, ...children) => ({ ...props, key, _tag: "Group", children }),
  sprite: (key, props) => ({ ...props, key, _tag: "Sprite" }),
  nineSlice: (key, props) => ({ ...props, key, _tag: "NineSlice" }),
  tilemap: (key, props) => ({ ...props, key, _tag: "Tilemap" }),
  bitmapText: (key, props) => ({ ...props, key, _tag: "BitmapText" }),
  parallax: (key, props) => ({ ...props, key, _tag: "Parallax" }),
  camera: (key, camera, ...children) => ({ _tag: "Camera", key, camera, children }),
  circle: (key: string, props: Circle): Node => ({ ...props, key, _tag: "Circle" }),
  rect: (key: string, props: Rect): Node => ({ ...props, key, _tag: "Rect" }),
  image: (key: string, props: Image): Node => ({ ...props, key, _tag: "Image" }),
  text: (key: string, props: Text): Node => ({ ...props, key, _tag: "Text" })
}

/**
 * Set the backing pixel ratio independently of the screen’s logical coordinates.
 *
 * @example
 * ```ts
 * import { Canvas } from "arcadekit/browser"
 *
 * export const retina = Canvas.configure({ pixelRatio: 2 })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function configure(options: Renderer.Resolution = {}) {
  const open: Renderer.Drawer<Node, Node2D.Pose>["open"] = (canvas, size, duration) => Effect.gen(function*() {
    const ctx = canvas.getContext("2d")
    if (!ctx) {
      return yield* new Renderer.Unavailable({ backend: "Canvas", cause: new Error("The canvas has no 2D context") })
    }
    const fade = crossfade(canvas, duration)
    let presented: number | undefined
    let [width, height] = size
    let display: number | undefined
    const buffer = () => {
      const ratio = Renderer.pixelRatio(options, display)
      return [Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio))] as const
    }
    ;[canvas.width, canvas.height] = buffer()
    const device: Renderer.Device<Node> = {
      resize(size, ratio) {
        [width, height] = size
        display = ratio
      },
      present(nodes, foreground, time) {
        // Keep the outgoing picture before a new buffer loses it.
        if (presented !== undefined && presented !== foreground) fade.capture(time)
        presented = foreground
        const [across, down] = buffer()
        // Setting either one clears the canvas and its state, even to the value it has.
        if (canvas.width !== across) canvas.width = across
        if (canvas.height !== down) canvas.height = down
        ctx.clearRect(0, 0, across, down)
        if (across === width && down === height) drawNodes(ctx, nodes)
        else {
          ctx.save()
          try {
            ctx.scale(across / width, down / height)
            drawNodes(ctx, nodes)
          } finally { ctx.restore() }
        }
        fade.blend(ctx, time)
      }
    }
    return device
  })
  const stage: Stage<Node, Node2D.Pose> = {
    space: Node2D.space,
    place: (key, { x, y, angle }, nodes) => draw.group(key, { transform: Mat3.compose(Vec2.make(x, y), angle) }, ...nodes),
    // It stays upright, whatever carries it.
    camera: (key, { zoom = 1 }: Pick<Partial<Camera2D.Camera>, "zoom">, { x, y }, nodes, [width, height]) => [draw.camera(key, Camera2D.make({
      center: Vec2.make(x, y), viewport: Viewport.make(width, height), zoom
    }), ...nodes)],
    layer: (key, nodes) => draw.group(key, {}, ...nodes)
  }
  return {
    /** Draws the nodes of `Draw2D`, and what nodes {@link paint}, with these settings. */
    layer: Layer.mergeAll(
      Layer.succeed(Renderer2D, {
        open,
        draw: {
          ...draw, fade: (key, opacity, shape) => draw.group(key, { opacity }, shape as Node),
          clip: (key, clip, shapes) => draw.group(key, { clip }, ...shapes as readonly Node[]),
          quads: (key, props) => draw.paint(key, ctx => quads(ctx, props)),
          ...drawsElements() && { element: (key: string, props: ElementShape): Node => ({ ...props, key, _tag: "Element" }) }
        },
        stage
      }),
      Layer.succeed(Canvas2D, { draw, stage, open })
    )
  }
}

/** There for nodes that {@link paint}, which no other renderer can show. */
export class Canvas2D extends Context.Service<Canvas2D, Renderer.Drawer<Node, Node2D.Pose> & {
  readonly draw: Draw
}>()("arcadekit/browser/Canvas/Canvas2D") {}

/** What a node paints with. */
export interface Painting extends Draw, Renderer.Seen {}

/**
 * Draw something for this node by hand, where the node is and behind what is below it. It runs before each displayed
 * frame, so one node can draw thousands of equal things at little cost. It cannot change anything.
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const paint = <R = never>(
  view: (h: Painting) => Renderer.Content<Node> | Effect.Effect<Renderer.Content<Node>, never, R>
): Effect.Effect<void, never, Making | OnPage | Canvas2D | Deferred<R>> => painting(Canvas2D)(({ draw }) => draw)(view)

/**
 * Draws the nodes of `Draw2D` with the browser's 2D canvas. Provide it to the program that runs the page.
 *
 * @category Layers
 * @since 1.0.0-alpha.3
 */
export const layer = configure().layer

/** Clip and map one world view, preserving the enclosing transform. */
export function withCamera(ctx: CanvasRenderingContext2D, camera: Camera2D.Camera, paint: () => undefined) {
  const { matrix: m, viewport: v } = camera
  ctx.save()
  try {
    ctx.beginPath()
    ctx.rect(v.x, v.y, v.width, v.height)
    ctx.clip()
    ctx.transform(m[0], m[1], m[3], m[4], m[6], m[7])
    paint()
  } finally {
    ctx.restore()
  }
}

/** A rectangle with round corners, a line inside its edge, or both. */
function rounded(ctx: CanvasRenderingContext2D, { x, y, width, height, radius = 0, stroke }: Rect) {
  const half = Math.min(Math.abs(width), Math.abs(height)) / 2, round = Math.min(Math.max(radius, 0), half)
  const line = Math.min(Math.max(stroke?.width ?? 0, 0), half)
  const left = Math.min(x, x + width), top = Math.min(y, y + height)
  const trace = (inset: number) => ctx.roundRect(
    left + inset, top + inset, Math.abs(width) - 2 * inset, Math.abs(height) - 2 * inset, Math.max(0, round - inset)
  )
  // The fill goes on for half a pixel under the line, so that nothing shines through between them.
  const { a, b } = ctx.getTransform(), under = Math.min(line, 0.5 / Math.hypot(a, b))
  ctx.beginPath()
  trace(line - under)
  ctx.fill()
  if (!stroke || line === 0) return
  ctx.fillStyle = stroke.color
  ctx.beginPath()
  trace(0)
  trace(line)
  ctx.fill("evenodd")
}

/** Paint a sibling list without clearing the surface. */
/** Its place for a pointer is not said here, because the page knows better what covers it. */
function element(ctx: CanvasRenderingContext2D, { element, x, y, width, height }: ElementShape) {
  try {
    (ctx as unknown as Drawing).drawElementImage(element, x, y, width, height, { preserveElementGeometry: true })
  } catch (cause) {
    // The browser has not shown it yet.
    if (!(cause instanceof DOMException && cause.name === "InvalidStateError")) throw cause
  }
}
interface Drawing {
  readonly drawElementImage: (element: Element, x: number, y: number, width: number, height: number, options: { readonly preserveElementGeometry: boolean }) => void
}

export function drawNodes(ctx: CanvasRenderingContext2D, nodes: readonly Node[]) {
  const keys = new Set<string>()
  for (const node of nodes) {
    if (keys.has(node.key)) throw new TypeError(`Duplicate canvas key ${node.key}`)
    keys.add(node.key)
    if (node._tag === "Camera") {
      withCamera(ctx, node.camera, () => { drawNodes(ctx, node.children) })
      continue
    }
    switch (node._tag) {
      case "Paint":
        ctx.save()
        try { node.paint(ctx) } finally { ctx.restore() }
        continue
      case "Path": ctx.fillStyle = node.fill; ctx.fill(node.path); continue
      case "Batch":
        for (const s of node.sprites) ctx.drawImage(node.image, ...s.region, s.x, s.y, s.width, s.height)
        continue
      case "Group": {
        const m = node.transform
        ctx.save()
        try {
          if (m) ctx.transform(m[0], m[1], m[3], m[4], m[6], m[7])
          if (node.mask) ctx.clip(node.mask)
          if (node.clip) {
            const { x, y, width, height } = node.clip
            ctx.beginPath()
            ctx.rect(x, y, width, height)
            ctx.clip()
          }
          if (node.filter !== undefined) ctx.filter = node.filter
          if (node.blend) ctx.globalCompositeOperation = node.blend
          if (node.smoothing !== undefined) ctx.imageSmoothingEnabled = node.smoothing
          if (node.opacity !== undefined) {
            if (!(node.opacity >= 0 && node.opacity <= 1)) throw new RangeError("Invalid group opacity")
            ctx.globalAlpha *= node.opacity
          }
          drawNodes(ctx, node.children)
        } finally { ctx.restore() }
        continue
      }
      case "NineSlice": Sprites.slice(ctx, node); continue
      case "Tilemap": Sprites.tiles(ctx, node); continue
      case "BitmapText": Sprites.bitmap(ctx, node); continue
      case "Parallax": Sprites.backdrop(ctx, node); continue
      case "Element": element(ctx, node); continue
      case "Sprite": ctx.drawImage(node.image, ...node.region, node.x, node.y, node.width, node.height); continue
    }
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
        if (node.radius || node.stroke) rounded(ctx, node)
        else ctx.fillRect(node.x, node.y, node.width, node.height)
        break
      case "Text":
        ctx.font = node.font
        ctx.fillText(node.value, node.x, node.y)
        break
    }
  }
}
