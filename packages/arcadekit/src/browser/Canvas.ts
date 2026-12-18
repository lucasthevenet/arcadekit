import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import type * as Scene from "../Scene.js"
import type * as Camera2D from "../camera/Camera2D.js"
import * as Sprites from "./sprites.js"
import type { Mat3 } from "../math/Mat3.js"
import * as Renderer from "./Renderer.js"
import { crossfade } from "./crossfade.js"

export class CanvasUnavailable extends Data.TaggedError("CanvasUnavailable") {}

interface Shape {
  readonly x: number
  readonly y: number
  readonly fill: string
}
interface Circle extends Shape { readonly radius: number }
interface Rect extends Shape { readonly width: number; readonly height: number }
interface Image extends Omit<Rect, "fill"> { readonly image: CanvasImageSource }
interface Text extends Shape { readonly value: string; readonly font: string }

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
  readonly transform?: Mat3
  readonly mask?: Path2D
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

export type { Bindings, Frame } from "./Renderer.js"
export type Panel<D extends Scene.Spec, Extra = unknown> = Renderer.Panel<D, typeof draw, Node, Extra>
export type View<D extends Scene.Spec> = Renderer.View<D, typeof draw, Node>
export type Screen<D extends Scene.Spec, E = never, R = never> =
  Renderer.Screen<D, E, R, typeof draw, Node, CanvasUnavailable>
export type ScenePanel<D extends Scene.Spec, S extends Scene.Any, Extra = unknown> =
  Renderer.ScenePanel<D, S, typeof draw, Node, Extra>
export type Layout<S extends Scene.Any, A extends Renderer.Sources<S> = {}> = Renderer.Layout<S, typeof draw, Node, A>
export type Stage<S extends Scene.Any, I extends S, E, R, P> =
  Renderer.Stage<S, I, E, R, P, typeof draw, Node, CanvasUnavailable>

/**
 * Set the backing pixel ratio independently of the screen’s logical coordinates. Use the returned builders for a single scene or a composed game.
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
  return Renderer.define<typeof draw, Node, CanvasUnavailable>({
    draw,
    open: (canvas, size, duration) => Effect.gen(function*() {
      const ctx = canvas.getContext("2d")
      if (!ctx) return yield* Effect.fail(new CanvasUnavailable())
      let fade = crossfade(canvas, duration)
      let presented: number | undefined
      let ratio = Renderer.pixelRatio(options), current = size
      const resize = (next: Renderer.Size) => {
        current = next
        canvas.width = Math.max(1, Math.round(next[0] * ratio))
        canvas.height = Math.max(1, Math.round(next[1] * ratio))
        presented = undefined
        fade = crossfade(canvas, duration)
      }
      resize(size)
      const device: Renderer.Device<Node> = {
        resize,
        present(batches, id, time) {
          if (options.resolution) {
            const next = Renderer.pixelRatio(options)
            if (next !== ratio) { ratio = next; resize(current) }
          }
          if (presented !== undefined && presented !== id) fade.capture(time)
          presented = id
          ctx.clearRect(0, 0, canvas.width, canvas.height)
          if (ratio === 1) {
            for (const batch of batches) drawNodes(ctx, batch.nodes)
          } else {
            ctx.save()
            try {
              ctx.scale(canvas.width / current[0], canvas.height / current[1])
              for (const batch of batches) drawNodes(ctx, batch.nodes)
            } finally { ctx.restore() }
          }
          fade.blend(ctx, time)
        }
      }
      return device
    })
  })
}

export const { scene, game } = configure()

/** Draw one interpolated frame. No state is written back to the simulation. */
export function render<D extends Scene.Spec>(
  ctx: CanvasRenderingContext2D, screen: View<D>, frame: Renderer.Frame<D>
) {
  ctx.clearRect(0, 0, ...screen.size)
  paint(ctx, screen, frame)
}

/** Draw a single scene on the shared surface, leaving lower layers in place. */
export function paint<D extends Scene.Spec>(ctx: CanvasRenderingContext2D, panel: Panel<D>, frame: Renderer.Frame<D>) {
  const output = panel.view(draw, frame)
  const nodes: readonly Node[] = Array.isArray(output) ? output : [output]
  drawNodes(ctx, nodes)
}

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

/** Paint a sibling list without clearing the surface. */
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
        ctx.fillRect(node.x, node.y, node.width, node.height)
        break
      case "Text":
        ctx.font = node.font
        ctx.fillText(node.value, node.x, node.y)
        break
    }
  }
}
