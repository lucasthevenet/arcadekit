import type * as V from "vgpu"
import type { Asset } from "arcadekit/assets"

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

type Write = (out: Instance, index: number) => void
export type Bindings = Readonly<Record<string, unknown>>
type Call = Omit<V.DrawCallOptions, "target">
export type Node = { readonly key: string } & (
  | { readonly _tag: "Rect"; readonly props: Rect }
  | { readonly _tag: "Circle"; readonly props: Circle }
  | { readonly _tag: "Sprite"; readonly image: Asset.Texture; readonly props: Sprite }
  | { readonly _tag: "Batch"; readonly image: Asset.Texture | null; readonly count: number; readonly write: Write }
  | { readonly _tag: "Effect"; readonly shader: V.ShaderSource; readonly set: Bindings; readonly blend: V.BlendPreset }
  | { readonly _tag: "Draw"; readonly options: V.DrawOptions; readonly set: Bindings; readonly call: Call }
)

export interface Draw {
  readonly rect: (key: string, props: Rect) => Node
  readonly circle: (key: string, props: Circle) => Node
  readonly sprite: (key: string, image: Asset.Texture, props: Sprite) => Node
  readonly batch: (key: string, image: Asset.Texture | null, count: number, write: Write) => Node
  readonly effect: (key: string, shader: V.ShaderSource, set?: Bindings, blend?: V.BlendPreset) => Node
  /** Reuse the options object. Supply changing uniforms and instance counts separately. */
  readonly draw: (key: string, options: V.DrawOptions, set?: Bindings, call?: Call) => Node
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
  draw: (key, options, set = {}, call = {}) => ({ _tag: "Draw", key, options, set, call })
}
