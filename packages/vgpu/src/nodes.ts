import type * as V from "vgpu"
import type { Asset } from "arcadekit/assets"
import type { Use } from "./resources.js"

interface Position {
  readonly x: number
  readonly y: number
  readonly alpha?: number
}

export interface Rect extends Position {
  readonly width: number
  readonly height: number
  readonly fill: number
  readonly rotation?: number
}

export interface Circle extends Position {
  readonly radius: number
  readonly fill: number
}

export interface Sprite extends Position {
  readonly width?: number
  readonly height?: number
  readonly frame?: readonly [x: number, y: number, width: number, height: number]
  readonly tint?: number
  readonly rotation?: number
}

/** A scratch row. Every write starts from the image size or a unit white square. */
export interface Instance {
  x: number
  y: number
  width: number
  height: number
  tint: number
  alpha: number
  rotation: number
}

/** What the callback of `h.frame` receives. */
export interface FrameContext {
  /** The open frame. The adapter draws the canvas in it after the callbacks, and then submits it. */
  readonly frame: V.Frame
  readonly use: Use
  readonly gpu: V.Gpu
  readonly surface: V.Surface
}

type Write = (out: Instance, index: number) => void
export type Bindings = Readonly<Record<string, unknown>>
type Bound = Bindings | ((use: Use) => Bindings)
type Call = Omit<V.DrawCallOptions, "target">
export type Node = { readonly key: string } & (
  | { readonly _tag: "Rect"; readonly props: Rect }
  | { readonly _tag: "Circle"; readonly props: Circle }
  | { readonly _tag: "Sprite"; readonly image: Asset.Texture; readonly props: Sprite }
  | { readonly _tag: "Batch"; readonly image: Asset.Texture | null; readonly count: number; readonly write: Write }
  | { readonly _tag: "Effect"; readonly shader: V.ShaderSource; readonly set: Bound; readonly blend: V.BlendPreset }
  | { readonly _tag: "Draw"; readonly options: V.DrawOptions; readonly set: Bound; readonly call: Call }
  | { readonly _tag: "Frame"; readonly run: (context: FrameContext) => void }
)

export interface Draw {
  readonly rect: (key: string, props: Rect) => Node
  readonly circle: (key: string, props: Circle) => Node
  readonly sprite: (key: string, image: Asset.Texture, props: Sprite) => Node
  readonly batch: (key: string, image: Asset.Texture | null, count: number, write: Write) => Node
  /**
   * Run a fullscreen fragment shader. `set` holds its bindings, and a `Vgpu.resource` is a valid value in it, as in
   * `{ image }`. For a part of a resource, or for what an `h.frame` has just computed, pass a function, as in
   * `use => ({ image: use(history).newest })`. It runs after every `h.frame`, right before this node is drawn.
   */
  readonly effect: (
    key: string, shader: V.ShaderSource, set?: Bindings | ((use: Use) => Bindings), blend?: V.BlendPreset
  ) => Node
  /**
   * Reuse the options object. Supply changing uniforms and instance counts separately. `set` takes resources and a
   * function of `use`, as in `effect`.
   */
  readonly draw: (
    key: string, options: V.DrawOptions, set?: Bindings | ((use: Use) => Bindings), call?: Call
  ) => Node
  /**
   * Run compute and offscreen passes of your own. `run` is called each time the panel is drawn, and not when the view
   * runs only to say which children it places. Every `h.frame` runs before the canvas is drawn, in paint order, so it
   * can come after the nodes that show its result. The node keeps the resources it has used until it goes away.
   */
  readonly frame: (key: string, run: (context: FrameContext) => void) => Node
}

export const draw: Draw = {
  rect: (key, props) => ({ _tag: "Rect", key, props }),
  circle: (key, props) => ({ _tag: "Circle", key, props }),
  sprite: (key, image, props) => ({ _tag: "Sprite", key, image, props }),
  batch(key, image, count, write) {
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError("Invalid instance count")
    return { _tag: "Batch", key, image, count, write }
  },
  effect: (key, shader, set = {}, blend = "alpha") => ({ _tag: "Effect", key, shader, set, blend }),
  draw: (key, options, set = {}, call = {}) => ({ _tag: "Draw", key, options, set, call }),
  frame: (key, run) => ({ _tag: "Frame", key, run })
}
