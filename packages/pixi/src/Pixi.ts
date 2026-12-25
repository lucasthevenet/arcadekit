import * as P from "pixi.js"
import { Node2D } from "arcadekit"
import type { Asset } from "arcadekit/assets"
import { Renderer, Retained, WebGL } from "arcadekit/browser"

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

export type Image = Asset.Texture | P.Texture
export interface Sprite extends Transform {
  readonly anchor?: number | readonly [number, number]
  readonly width?: number
  readonly height?: number
  readonly frame?: readonly [x: number, y: number, width: number, height: number]
}
export interface Rect extends Transform {
  readonly width: number
  readonly height: number
  readonly radius?: number
  readonly fill: number
}
export interface Circle extends Transform {
  readonly radius: number
  readonly fill: number
}
export interface Text extends Transform {
  readonly fontSize?: number
  readonly fontFamily?: string
  readonly fill?: number
  readonly anchor?: number | readonly [number, number]
}

type Write = (particle: P.Particle, index: number) => void
export type Node = { readonly key: string } & (
  | { readonly _tag: "Container"; readonly props: Transform; readonly children: readonly Node[] }
  | { readonly _tag: "Rect"; readonly props: Rect }
  | { readonly _tag: "Circle"; readonly props: Circle }
  | { readonly _tag: "Text"; readonly props: Text; readonly value: string }
  | { readonly _tag: "Sprite"; readonly props: Sprite; readonly image: Image }
  | { readonly _tag: "Batch"; readonly props: Transform; readonly image: Image; readonly count: number; readonly write: Write }
)

export interface Draw {
  readonly rect: (key: string, props: Rect) => Node
  readonly circle: (key: string, props: Circle) => Node
  readonly text: (key: string, value: string, props?: Text) => Node
  readonly sprite: (key: string, image: Image, props?: Sprite) => Node
  readonly container: {
    <const C extends readonly Renderer.Child<Node>[]>(key: string, ...children: C): Renderer.Parent<Node, C[number]>
    <const C extends readonly Renderer.Child<Node>[]>(
      key: string, props: Transform, ...children: C
    ): Renderer.Parent<Node, C[number]>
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

function place(parent: P.Container, child: P.Container, index: number) {
  if (parent.children[index] !== child) parent.addChildAt(child, index)
}

function textures(scaleMode: "nearest" | "linear") {
  const live = new Map<Asset.Texture, { texture: P.Texture; refs: number }>()
  return (image: Image) => {
    if (image instanceof P.Texture) return { texture: image, release() {} }
    let slot = live.get(image)
    if (!slot) {
      const source = new P.ImageSource({ resource: image, scaleMode })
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
}

function item(node: Node, acquire: ReturnType<typeof textures>): Retained.Item<Node, P.Container> {
  let object: P.Container
  let release: (() => void) | undefined
  let compatible: ((next: Node) => boolean) | undefined
  let update: Retained.Item<Node, P.Container>["update"] | undefined
  switch (node._tag) {
    case "Container":
      object = new P.Container()
      break
    case "Rect":
    case "Circle": {
      const shape = new P.Graphics()
      object = shape
      update = (next, prev) => {
        if (next._tag === "Rect") {
          const { width, height, fill, radius = 0 } = next.props
          if (prev?._tag === "Rect" && prev.props.width === width && prev.props.height === height &&
            prev.props.fill === fill && (prev.props.radius ?? 0) === radius) return
          shape.clear().roundRect(0, 0, width, height, radius).fill(fill)
        } else if (next._tag === "Circle") {
          const { radius, fill } = next.props
          if (prev?._tag === "Circle" && prev.props.radius === radius && prev.props.fill === fill) return
          shape.clear().circle(0, 0, radius).fill(fill)
        }
      }
      break
    }
    case "Text": {
      const label = new P.Text()
      object = label
      update = next => {
        if (next._tag !== "Text") return
        label.text = next.value
        label.style.fontFamily = next.props.fontFamily ?? "sans-serif"
        label.style.fontSize = next.props.fontSize ?? 16
        label.style.fill = next.props.fill ?? 0xffffff
        vector(label.anchor, next.props.anchor ?? 0)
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
  return {
    object, ...(compatible && { compatible }),
    update(next, previous) {
      transform(object, next.props)
      update?.(next, previous)
    },
    destroy() {
      object.destroy()
      release?.()
    }
  }
}

type Builder = Renderer.Builder<Draw, Node, Node2D.Pose>

/**
 * Create PixiJS builders with shared settings. Use nearest-neighbour sampling to keep pixel art sharp when scaling bitmaps.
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
export function configure(settings: Settings = {}): Builder {
  return Renderer.define({
    draw,
    nodes: {
      space: Node2D.space,
      place: (key, { x, y, angle }, nodes: readonly Node[]) => draw.container(key, { x, y, rotation: angle }, ...nodes)
    },
    open: (canvas, size, fade) => WebGL.open<Node>("PixiJS", canvas, size, fade, settings, async ratio => {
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
          background: settings.background ?? 0, antialias: settings.antialias ?? false,
          preserveDrawingBuffer: settings.preserveDrawingBuffer ?? false
        })
      } catch (cause) {
        try { close() } catch { /* Only some systems may have initialized. */ }
        throw cause
      }
      const stage = new P.Container()
      const acquire = textures(settings.scaleMode ?? "linear")
      const tree = Retained.tree<Node, P.Container>(stage, node => item(node, acquire), place)
      return {
        setRatio: (next, [width, height]) => renderer.resize(width, height, next),
        resize: ([width, height]) => renderer.resize(width, height),
        present(nodes) {
          tree.update(nodes)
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
  })
}

const defaults = configure()
/**
 * Say how one class of nodes looks. A view with a `size` has a canvas of its own, which the page shows. Any other one is
 * drawn on the canvas of such a view, with `h.nodes`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node2D } from "arcadekit"
 * import { Pixi } from "@arcadekit/pixi"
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
 * const BuoyView = Pixi.node(Buoy, h => h.circle("float", { radius: 12, fill: 0xeb796f }))
 * export const BayView = Pixi.node(Bay, { size: [320, 180] }, h => h.nodes(BuoyView))
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const node: Builder["node"] = defaults.node
