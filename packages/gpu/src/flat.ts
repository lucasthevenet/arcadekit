import { Node2D } from "arcadekit"
import type { Draw2D, Renderer } from "arcadekit/browser"
import { cast } from "./declare.js"

/** Where the origin of something is on the surface, and how far its x axis and its y axis go there for one unit. */
export interface Placed {
  readonly x: number
  readonly y: number
  readonly across: readonly [x: number, y: number]
  readonly down: readonly [x: number, y: number]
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

export const corner: Placed = { x: 0, y: 0, across: [1, 0], down: [0, 1] }
const group = (at: Placed, shapes: readonly Flat[], opacity = 1): Flat => ({ _tag: "Group", at, opacity, shapes })
function turned({ x, y, angle, scale = 1 }: Node2D.Pose & { readonly scale?: number }): Placed {
  const c = Math.cos(angle) * scale, s = Math.sin(angle) * scale
  return { x, y, across: [c, s], down: [-s, c] }
}

const draw: Draw2D.Vocabulary<Flat> = {
  circle: (_, props) => ({ _tag: "Circle", props }),
  rect: (_, props) => ({ _tag: "Rect", props }),
  text: (_, props) => ({ _tag: "Text", props }),
  image: (_, props) => ({ _tag: "Picture", props }),
  sprite: (_, props) => ({ _tag: "Picture", props }),
  quads: (_, props) => ({ _tag: "Quads", props }),
  clip: (_, clip, shapes) => ({ _tag: "Group", at: corner, opacity: 1, shapes, clip }),
  transform: (_, [a, b, , c, d, , x, y], shapes) => group({ x, y, across: [a, b], down: [c, d] }, shapes),
  fade: (_, opacity, shape) => group(corner, [shape], opacity)
}
const stage: Renderer.Stage<Flat, Node2D.Pose> = {
  space: Node2D.space,
  place: (_, pose, shapes) => group(turned(pose), shapes),
  camera: (_, { placed }: Renderer.View2D, __, shapes) => [group(turned(placed), shapes)],
  layer: (_, shapes) => group(corner, shapes)
}
export const plane = { draw: cast<Draw>(draw), stage }
