/** Bodies and rays near an area where a page lacks something. They take it as larger than it is, and never as smaller. */
import { type Area, axes, endsOf, inPlane, inSpace } from "../../internal/node/missing.js"
import { stood } from "../../internal/node/place.js"
import type { Live } from "../../internal/node/tree.js"
import { magnitude } from "../../math/internal.js"
import * as Node2D from "../../Node2D.js"
import * as Node3D from "../../Node3D.js"
import type { Shape as Flat } from "../2d/Shape.js"
import type { Shape as Solid } from "../3d/Shape.js"

export type Shape = Solid | Flat

/** How far a shape reaches from its middle, however it is turned. */
export function radiusOf(shape: Shape): number {
  switch (shape.kind) {
    case "circle":
    case "sphere": return shape.radius
    case "box": return magnitude(shape.width / 2, shape.height / 2, "depth" in shape ? shape.depth / 2 : 0)
    case "capsule": return shape.length / 2 + shape.radius
    case "cylinder":
    case "cone": return magnitude(shape.height / 2, shape.radius, 0)
    case "polygon": return Math.max(...shape.points.map(({ x, y }) => magnitude(x, y, 0)))
    case "hull": return Math.max(...shape.points.map(({ x, y, z }) => magnitude(x, y, z)))
    case "compound": return Math.max(...shape.parts.map(({ shape, position: { x, y, z } = { x: 0, y: 0, z: 0 } }) => magnitude(x, y, z) + radiusOf(shape)))
    case "mesh": return magnitude(
      Math.max(-shape.min.x, shape.max.x), Math.max(-shape.min.y, shape.max.y), Math.max(-shape.min.z, shape.max.z))
    default: return shape satisfies never
  }
}

/** What a node keeps for its body. */
interface Bodied<S> {
  readonly definition: () => { readonly shape: S }
  /** The cell that holds the definition, if that can change. */
  readonly at?: number
}
/** That in space. Only it can be a mesh. */
export const bodyOf = (node: Live) => node.parts.get("Physics3D") as Bodied<Solid> | undefined
/** Where the body of a node stood at the last commit, in space or in the plane. */
export function areasOf(node: Live): readonly Area[] {
  const solid = bodyOf(node), flat = node.parts.get("Physics2D") as Bodied<Flat> | undefined
  return [
    ...solid ? [inSpace(stood(node, Node3D.space)!, radiusOf(solid.definition().shape))] : [],
    ...flat ? [inPlane(stood(node, Node2D.space)!, radiusOf(flat.definition().shape))] : []
  ]
}

/** A place, or how far to go along each axis. */
export type Spot = { readonly x: number; readonly y: number; readonly z?: number }
/** Where somebody asks the bodies. Without a shape it is a point, and without a way it stays where it is. */
export interface Region {
  readonly at: Spot
  readonly shape?: Shape
  /** For so far, or for so many seconds at this velocity. */
  readonly way?: { readonly direction: Spot; readonly distance: number } | { readonly velocity: Spot; readonly seconds: number }
  /** How far it also looks on every side of itself. */
  readonly around?: number
}
/** How far something gets before it touches one of the areas of its dimension. It is Infinity when it touches none. The ground is in space. */
export function wayTo(areas: readonly Area[], dimension: 2 | 3, { at: from, shape, way, around = 0 }: Region): number {
  const direction: Spot = !way ? { x: 0, y: 0 } : "velocity" in way ? way.velocity : way.direction
  const speed = magnitude(direction.x, direction.y, direction.z ?? 0), length = speed || 1, radius = around + (shape ? radiusOf(shape) : 0)
  const distance = !way ? 0 : "velocity" in way ? speed * way.seconds : way.distance
  return Math.min(...areas.map(area => {
    if ((area.of === "plane") !== (dimension === 2)) return Infinity
    const { min, max } = endsOf(area)
    let enters = 0, leaves = distance
    for (const axis of axes[area.of]) {
      const at = from[axis] ?? 0, low = min[axis] - radius, high = max[axis] + radius, by = (direction[axis] ?? 0) / length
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
