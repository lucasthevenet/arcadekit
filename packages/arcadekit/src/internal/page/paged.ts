/** What a page keeps for a node, and how a node says what it draws. The tree only has room for it, and knows nothing of it. */
import type { Box } from "../../browser/Canvas.js"
import type { Mat3 } from "../../math/Mat3.js"
import type { Live, Run, Space } from "../node/tree.js"

/** What one node of a page adds to a surface: shapes, the camera that looks at them, that they are a picture of their own, how much is seen of them, how large they are, or what is around them. */
export type Drawing = { readonly by: By } & (
  /** Draws something around the shapes of all that is below the node, such as what cuts them. */
  | { readonly _tag: "Around"; readonly around: (key: string, shapes: readonly any[]) => readonly unknown[] }
  /** What `stays` is drawn from the origin of the picture, whatever carries the node. */
  | { readonly _tag: "Shapes"; readonly stays: boolean; readonly draw: (at: Seen) => unknown }
  /**
   * Looks at the picture. `chosen` is 0 for one that was never made current, and higher for one that was so later. `look`
   * gives a `Sight`, or an effect that gives one. `pose` is where it is at a tick, for what is not drawn.
   */
  | { readonly _tag: "Camera"; readonly chosen: () => number; readonly look: (at: Seen) => unknown; readonly pose: Run<unknown> }
  /** A picture of its own, which fills the surface. */
  | { readonly _tag: "Layer"; readonly box?: undefined }
  /** One that fills only `box` of the surface. `clip` cuts shapes to that, with the renderer that the node asked for. */
  | { readonly _tag: "Layer"; readonly box: Run<Box>; readonly clip: Clip }
  /** For the node and all below it. `opacity` gives a number, nothing to hide them, or an effect that gives those. `fade` draws a shape with it. */
  | { readonly _tag: "Item"; readonly opacity: (at: Seen) => unknown; readonly fade: (key: string, opacity: number, shape: any) => unknown }
  /**
   * For the node and all below it, after its place. `own` gives its matrix, and nothing while it is being asked.
   * `put` draws shapes through a matrix.
   */
  | { readonly _tag: "Scale"; readonly own: (node: Live) => Mat3 | undefined; readonly put: (key: string, matrix: Mat3, shapes: readonly any[]) => unknown }
)
/** Show only what lies in the box. */
export type Clip = (key: string, box: Box, shapes: readonly any[]) => unknown
/** The renderer that a node draws with, and the name that a program provides it under. */
export interface By<R = any> {
  readonly name: string
  readonly renderer: R
}
/** The surface that is drawn, and how far the display is from the last tick to this one. */
export interface Seen {
  readonly alpha: number
  readonly size: readonly [number, number]
}

/** What a node can know of the surface it is drawn on. */
export interface Screen {
  /**
   * Its logical size. For a surface that fills its element it is the size of that element now, in CSS pixels, which can
   * have a fraction.
   */
  readonly size: readonly [number, number]
  /**
   * Milliseconds of processor time that the last draw of it took. Time on the graphics card is not in it. It is zero
   * before the first draw.
   */
  readonly cost: number
  /**
   * Milliseconds the graphics card needed for a recent draw of it. The number arrives some frames after that draw, and
   * stays until a newer one does. Not every draw is timed, and Canvas 2D never is.
   */
  readonly gpuCost: number | undefined
}

/** Something with a size, which a layout puts somewhere before a page is drawn. */
export interface Control<P = any> {
  readonly space: Space<P>
  /** Whether it says where the controls below it go. */
  readonly arranges: boolean
  /** Where the last layout put it, from what holds it. Nothing, while it is not shown. */
  at: P | undefined
  /** Whether what it is scrolled in shows nothing of it, so that it need not be drawn. */
  away?: boolean
}

/** What a page keeps for one of its nodes. */
export class Paged {
  /** What is drawn for it, in the order it was declared, behind the nodes below it. */
  readonly drawings: Drawing[] = []
  /** What runs before each displayed frame, with the seconds since the last one. */
  readonly frames: ((seconds: number) => Run)[] = []
  control: Control | undefined
  /** The surface it was last drawn on, with all below it. */
  screen: Screen | undefined
  /** What a node that follows another one still plays when that one is gone. */
  ending: Run | undefined
  /** What it does right before it goes, while it still knows where it is. */
  parting: (() => void)[] | undefined
}

/** What the page keeps for a node. It begins with nothing, also for the node of a game that a surface shows. */
export const pagedOf = (node: Live): Paged => (node.paged ??= new Paged()) as Paged

/** Let a node and all below it do what they do right before they go. */
export function leave(node: Live) {
  if (node.freed) return
  pagedOf(node).parting?.forEach(last => last())
  node.children.forEach(leave)
}
