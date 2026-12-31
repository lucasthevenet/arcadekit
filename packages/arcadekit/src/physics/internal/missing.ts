/** Bodies and rays near an area where a page lacks something. They take it as larger than it is, and never as smaller. */
import type { Area } from "../../internal/node/missing.js"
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

const axes = ["x", "y", "z"] as const
/** A ray, or what a shape does that is cast. */
export interface Way<V = Vec3> {
  readonly direction: V
  readonly distance: number
}
const nowhere: Way = { direction: { x: 0, y: 0, z: 0 }, distance: 0 }
/**
 * How far something gets before it touches one of the areas. It is Infinity when it touches none. Without a shape it is a
 * point, and without a way it stays where it is.
 */
export function wayTo(areas: readonly Area[], from: Vec3, { direction, distance } = nowhere, shape?: Shape): number {
  const length = magnitude(direction.x, direction.y, direction.z) || 1, radius = shape ? radiusOf(shape) : 0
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
/** Whether a body touches one of the areas while it moves like this for so many seconds. */
export const meets = (areas: readonly Area[], shape: Shape, at: Vec3, by: Vec3, seconds: number): boolean =>
  wayTo(areas, at, { direction: by, distance: magnitude(by.x, by.y, by.z) * seconds }, shape) !== Infinity
