import type { Mesh, Vec } from "../mesh.ts"
import type { Axle } from "./parts.ts"
import type { Shape } from "./shape.ts"

/** One kind of car. It looks along -Z, stands on Y = 0 and has its middle at the origin. */
export interface Model {
  readonly body: Mesh
  /** The panes, drawn after everything solid. Only the part inside a window shape shows. */
  readonly glass: Mesh
  readonly wheel: Mesh
  readonly shapes: readonly Shape[]
  readonly axles: readonly [front: Axle, back: Axle]
  /** Half the distance between the wheels of an axle, and their radius. */
  readonly track: number
  readonly radius: number
  /** Where the two wipers turn, x and x, their height, and how far they reach. */
  readonly wipers: readonly [number, number, number, number]
  /** The second paint, for the roof and the lower flanks. */
  readonly tone: Vec
  /** Where a headlamp on the right shines from. The left one mirrors it. */
  readonly lamps: readonly { readonly at: Vec; readonly way: Vec }[]
  readonly tails: readonly Vec[]
}
