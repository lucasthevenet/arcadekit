import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import type * as Scene from "../Scene.js"
import type * as Camera2D from "../camera/Camera2D.js"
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

export type Node =
  | { readonly _tag: "Camera"; readonly key: string; readonly camera: Camera2D.Camera; readonly children: readonly Node[] }
  | (Circle & { readonly _tag: "Circle"; readonly key: string })
  | (Rect & { readonly _tag: "Rect"; readonly key: string })
  | (Image & { readonly _tag: "Image"; readonly key: string })
  | (Text & { readonly _tag: "Text"; readonly key: string })

export interface Draw {
  readonly camera: (key: string, camera: Camera2D.Camera, ...children: readonly Node[]) => Node
  readonly circle: (key: string, props: Circle) => Node
  readonly rect: (key: string, props: Rect) => Node
  readonly image: (key: string, props: Image) => Node
  readonly text: (key: string, props: Text) => Node
}

const draw: Draw = {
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

export const { scene, game } = Renderer.define<typeof draw, Node, CanvasUnavailable>({
  draw,
  open: (canvas, size, duration) => Effect.gen(function*() {
    const ctx = canvas.getContext("2d")
    if (!ctx) return yield* Effect.fail(new CanvasUnavailable())
    let fade = crossfade(canvas, duration)
    let presented: number | undefined
    const resize = ([width, height]: Renderer.Size) => {
      canvas.width = width
      canvas.height = height
      presented = undefined
      fade = crossfade(canvas, duration)
    }
    resize(size)
    const device: Renderer.Device<Node> = {
      resize,
      present(batches, id, time) {
        if (presented !== undefined && presented !== id) fade.capture(time)
        presented = id
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        for (const batch of batches) drawNodes(ctx, batch.nodes)
        fade.blend(ctx, time)
      }
    }
    return device
  })
})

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

function drawNodes(ctx: CanvasRenderingContext2D, nodes: readonly Node[]) {
  const keys = new Set<string>()
  for (const node of nodes) {
    if (keys.has(node.key)) throw new TypeError(`Duplicate canvas key ${node.key}`)
    keys.add(node.key)
    if (node._tag === "Camera") {
      withCamera(ctx, node.camera, () => { drawNodes(ctx, node.children) })
      continue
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
