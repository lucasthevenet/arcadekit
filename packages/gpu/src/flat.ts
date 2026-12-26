import { Node2D } from "arcadekit"
import { Camera2D, Viewport } from "arcadekit/camera"
import type { Draw2D, Renderer } from "arcadekit/browser"
import { cast } from "./declare.js"

/** Where something is on the surface, turned by `angle` radians and drawn `scale` times as large. */
export interface Placed {
  readonly x: number
  readonly y: number
  readonly angle: number
  readonly scale: number
}
type Draw = Draw2D.Vocabulary<unknown>
type Props<K extends keyof Draw> = Parameters<NonNullable<Draw[K]>>[1]
/** A shape in the plane, in the logical units of the surface. */
export type Flat =
  | { readonly _tag: "Circle"; readonly props: Props<"circle"> }
  | { readonly _tag: "Rect"; readonly props: Props<"rect"> }
  | { readonly _tag: "Text"; readonly props: Props<"text"> }
  | { readonly _tag: "Picture"; readonly props: Props<"image"> & Partial<Props<"sprite">> }
  | { readonly _tag: "Quads"; readonly props: Draw2D.Quads }
  | { readonly _tag: "Group"; readonly at: Placed; readonly opacity: number; readonly shapes: readonly Flat[]; readonly clip?: Box }
type Box = Parameters<Draw["clip"]>[1]

export const corner: Placed = { x: 0, y: 0, angle: 0, scale: 1 }
const group = (at: Partial<Placed>, shapes: readonly Flat[], opacity = 1): Flat => ({ _tag: "Group", at: { ...corner, ...at }, opacity, shapes })

const draw: Draw2D.Vocabulary<Flat> = {
  circle: (_, props) => ({ _tag: "Circle", props }),
  rect: (_, props) => ({ _tag: "Rect", props }),
  text: (_, props) => ({ _tag: "Text", props }),
  image: (_, props) => ({ _tag: "Picture", props }),
  sprite: (_, props) => ({ _tag: "Picture", props }),
  quads: (_, props) => ({ _tag: "Quads", props }),
  clip: (_, clip, shapes) => ({ _tag: "Group", at: corner, opacity: 1, shapes, clip }),
  fade: (_, opacity, shape) => group({}, [shape], opacity)
}
const stage: Renderer.Stage<Flat, Node2D.Pose> = {
  space: Node2D.space,
  place: (_, pose, shapes) => group(pose, shapes),
  // It stays upright, whatever carries it.
  camera: (_, { zoom = 1 }: { readonly zoom?: number }, { x, y }, shapes, [width, height]) => {
    const { matrix } = Camera2D.make({ center: { x, y }, viewport: Viewport.make(width, height), zoom })
    return [group({ x: matrix[6], y: matrix[7], scale: zoom }, shapes)]
  },
  layer: (_, shapes) => group({}, shapes)
}
export const plane = { draw: cast<Draw>(draw), stage }
