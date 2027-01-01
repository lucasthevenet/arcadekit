/** Bodies and rays near an area where a page lacks something. They take it as larger than it is, and never as smaller. */
import type { Area } from "../../internal/node/missing.js"
import type { Live } from "../../internal/node/tree.js"
import { magnitude } from "../../math/internal.js"
import type { Vec3 } from "../../math/Vec3.js"
import type { Shape } from "../3d/Shape.js"

/** How far a shape reaches from its middle, however it is turned. */
export function radiusOf(shape: Shape): number {
  switch (shape.kind) {
    case "sphere": return shape.radius
    case "box": return magnitude(shape.width / 2, shape.height / 2, shape.depth / 2)
    case "capsule": return shape.length / 2 + shape.radius
    case "cylinder":
    case "cone": return magnitude(shape.height / 2, shape.radius, 0)
    case "hull": return Math.max(...shape.points.map(({ x, y, z }) => magnitude(x, y, z)))
    case "compound": return Math.max(...shape.parts.map(({ shape, position: { x, y, z } = { x: 0, y: 0, z: 0 } }) => magnitude(x, y, z) + radiusOf(shape)))
    case "mesh": return magnitude(
      Math.max(-shape.min.x, shape.max.x), Math.max(-shape.min.y, shape.max.y), Math.max(-shape.min.z, shape.max.z))
    default: return shape satisfies never
  }
}

/** What a node keeps for its body in space. */
export interface Bodied {
  readonly definition: () => { readonly shape: Shape }
  /** The cell that holds the definition, if that can change. */
  readonly at?: number
}
export const bodyOf = (node: Live) => node.parts.get("Physics3D") as Bodied | undefined

const axes = ["x", "y", "z"] as const
/** Where somebody asks the bodies. Without a shape it is a point, and without a way it stays where it is. */
export interface Region<At = Vec3, V = Vec3, S = Shape> {
  readonly at: At
  readonly shape?: S
  /** For so far, or for so many seconds at this velocity. */
  readonly way?: { readonly direction: V; readonly distance: number } | { readonly velocity: V; readonly seconds: number }
  /** How far it also looks on every side of itself. */
  readonly around?: number
}
/** How far something gets before it touches one of the areas. It is Infinity when it touches none. */
export function wayTo(areas: readonly Area[], { at: from, shape, way, around = 0 }: Region): number {
  const direction = !way ? { x: 0, y: 0, z: 0 } : "velocity" in way ? way.velocity : way.direction
  const speed = magnitude(direction.x, direction.y, direction.z), length = speed || 1, radius = around + (shape ? radiusOf(shape) : 0)
  const distance = !way ? 0 : "velocity" in way ? speed * way.seconds : way.distance
  return Math.min(...areas.map(({ min, max }) => {
    let enters = 0, leaves = distance
    for (const axis of axes) {
      const at = from[axis], low = min[axis] - radius, high = max[axis] + radius, by = direction[axis] / length
      if (by === 0) {
        if (at < low || at > high) return Infinity
        continue
      }
      const [one, other] = [(low - at) / by, (high - at) / by]
      enters = Math.max(enters, Math.min(one, other))
      leaves = Math.min(leaves, Math.max(one, other))
    }
    return enters <= leaves ? enters : Infinity
  }))
}
