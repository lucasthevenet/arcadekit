import type * as V from "vgpu"
import type { Asset } from "arcadekit/assets"
import type { Pictures } from "arcadekit/browser"
import { Mat3 } from "arcadekit/math"
import type { Use } from "./resources.js"

type Color = Pictures.Color
type Image = Pictures.Image
type Text = Pictures.Text

interface Turned {
  readonly x: number
  readonly y: number
  /** Which way its x axis points, in radians. */
  readonly angle: number
  /** How long one unit of its x axis is there. */
  readonly scale: number
}
/** Where something is on the surface. Without a `scale` in `Draw2D.item` the four numbers say all of it. */
export interface Placed extends Turned {
  /** What takes each of its points to the surface, also when it leans over, is mirrored or is wider than high. */
  readonly matrix: Mat3.Mat3
}

interface Position {
  readonly x: number
  readonly y: number
  readonly alpha?: number
}

export interface Rect extends Position {
  readonly width: number
  readonly height: number
  readonly fill: Color
  readonly rotation?: number
  /** Rounds the corners, up to half of the shorter side. */
  readonly radius?: number
  /** A line inside the edge. The fill ends where it begins. */
  readonly stroke?: { readonly color: Color; readonly width: number }
}

export interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface Circle extends Position {
  readonly radius: number
  readonly fill: Color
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
  /** The open frame. The renderer draws the canvas in it after the callbacks, and then submits it. */
  readonly frame: V.Frame
  readonly use: Use
  readonly gpu: V.Gpu
  readonly surface: V.Surface
}

/** At the corner of the surface, as large as it is. */
export const origin: Placed = { x: 0, y: 0, angle: 0, scale: 1, matrix: Mat3.identity }
/** Where something is that is in a group. Every group comes here for each frame, so it is written out. */
export function within({ matrix: [a, b, , c, d, , left, top] }: Placed, { at, matrix }: Group): Placed {
  const cos = Math.cos(at.angle) * at.scale, sin = Math.sin(at.angle) * at.scale
  const [e, f, , g, h, , u, v] = matrix ?? [cos, sin, 0, -sin, cos, 0, at.x, at.y, 1]
  const across = a * e + c * f, rise = b * e + d * f, x = left + a * u + c * v, y = top + b * u + d * v
  return {
    x, y, angle: Math.atan2(rise, across), scale: Math.sqrt(across * across + rise * rise),
    matrix: [across, rise, 0, a * g + c * h, b * g + d * h, 0, x, y, 1]
  }
}
export const group = (key: string, at: Partial<Turned>, children: readonly Node[], look: Pick<Group, "opacity" | "clip" | "matrix"> = {}): Node =>
  ({ _tag: "Group", key, at: { x: 0, y: 0, angle: 0, scale: 1, ...at }, children, ...look })
/** Shapes that go together. */
interface Group {
  readonly at: Turned
  /** Where it is instead, when that cannot say it. */
  readonly matrix?: Mat3.Mat3
  readonly children: readonly Node[]
  /** Lets through what is behind each of them. A shader of the game does as it likes. */
  readonly opacity?: number
  /** Only what lies in it is shown. A shader of the game covers the whole surface. */
  readonly clip?: Box
}

type Write = (out: Instance, index: number) => void
export type Bindings = Readonly<Record<string, unknown>>
export type Bound = Bindings | ((use: Use, at: Placed) => Bindings)
type Call = Omit<V.DrawCallOptions, "target">
export type Node = { readonly key: string } & (
  | { readonly _tag: "Rect"; readonly props: Rect }
  | { readonly _tag: "Circle"; readonly props: Circle }
  | { readonly _tag: "Sprite"; readonly image: Image; readonly props: Sprite }
  | { readonly _tag: "Text"; readonly props: Text }
  | { readonly _tag: "Batch"; readonly image: Image | null; readonly count: number; readonly write: Write
      /** `"add"` makes what is behind them brighter. */
      readonly blend: "normal" | "add" }
  | { readonly _tag: "Effect"; readonly shader: V.ShaderSource; readonly set: Bound; readonly blend: V.BlendPreset }
  | { readonly _tag: "Draw"; readonly options: V.DrawOptions; readonly set: Bound; readonly call: Call }
  | { readonly _tag: "Frame"; readonly run: (context: FrameContext) => void }
  | { readonly _tag: "Group" } & Group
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
   *
   * It covers the whole surface, also in `Vgpu.paint`. The function gets the place of the node there as its second
   * argument, for a shader that needs it.
   */
  readonly effect: (
    key: string, shader: V.ShaderSource, set?: Bound, blend?: V.BlendPreset
  ) => Node
  /**
   * Reuse the options object. Supply changing uniforms and instance counts separately. `set` takes resources and a
   * function of `use`, as in `effect`, which also gets the place of the node.
   */
  readonly draw: (
    key: string, options: V.DrawOptions, set?: Bound, call?: Call
  ) => Node
  /**
   * Run compute and offscreen passes of your own. `run` is called each time the canvas is drawn, and not when a test
   * paints the surface. Every `h.frame` runs before the canvas is drawn, in paint order, so it can come after the shapes
   * that show its result. It keeps the resources it has used until the node stops returning it.
   */
  readonly frame: (key: string, run: (context: FrameContext) => void) => Node
}

export const draw: Draw = {
  rect: (key, props) => ({ _tag: "Rect", key, props }),
  circle: (key, props) => ({ _tag: "Circle", key, props }),
  sprite: (key, image, props) => ({ _tag: "Sprite", key, image, props }),
  batch(key, image, count, write) {
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError("Invalid instance count")
    return { _tag: "Batch", key, image, count, write, blend: "normal" }
  },
  effect: (key, shader, set = {}, blend = "alpha") => ({ _tag: "Effect", key, shader, set, blend }),
  draw: (key, options, set = {}, call = {}) => ({ _tag: "Draw", key, options, set, call }),
  frame: (key, run) => ({ _tag: "Frame", key, run })
}
