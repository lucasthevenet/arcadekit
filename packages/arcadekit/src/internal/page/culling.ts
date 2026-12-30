/**
 * What a picture does not show, so that nobody asks for it. Each shape can say how far it reaches. What stays in its place
 * below a node is one box then, which is tested once for each node that moves. It only counts as out of view when that is
 * certain. What does not say how far it reaches is always drawn.
 */
import type { Bounds2 } from "../../math/Bounds2.js"
import * as Bounds from "../../math/Bounds2.js"
import * as Quat from "../../math/Quat.js"
import type * as Vec3 from "../../math/Vec3.js"
import type * as Node2D from "../../Node2D.js"
import type * as Node3D from "../../Node3D.js"
import type { Drawing, Live, Seen, Space, Tree } from "../node/tree.js"
import type { Frustum } from "./camera3d.js"
import type { Stage } from "./drawing.js"
import { followedOf } from "./follow.js"
import { layerOf, type Spot } from "./standing.js"

interface Corner { readonly x: number; readonly y: number; readonly z?: number }
/** A box as it is seen from a node. */
export interface Extent {
  readonly min: Corner
  readonly max: Corner
  /** Whether what is in it throws a shadow, which can be in view when the box is not. */
  readonly casts?: boolean
  /** For something that can be changed in place: whether it was, so that this no longer holds. */
  readonly changed?: () => boolean
}
/** Where a light throws shadows, as a ball that is seen from its node. A sun stands `from` there in the world. */
export interface Shade extends Vec3.Vec3 {
  readonly radius: number
  readonly from?: readonly [number, number, number]
}
type Sees = "all" | "part" | "none"
/** Something that the props of a shape decide. */
export interface Decided {
  /** Whether it stays the same once it is there. */
  readonly fixed: boolean
  /** What it is now, as an effect when it can change. Nothing, while that is not known. */
  readonly now: (at: Seen) => unknown
  /** For what is fixed: how to find out that `now` would say something else than it did last. Nothing, when it never does. */
  readonly outdated?: () => (() => boolean) | undefined
}
/** How much a picture shows of a box that is seen from a spot. */
export type Field = (spot: Spot<unknown>, extent: Extent) => Sees

const unite = (a: Extent, b: Extent): Extent => ({
  min: { x: Math.min(a.min.x, b.min.x), y: Math.min(a.min.y, b.min.y), z: Math.min(a.min.z ?? 0, b.min.z ?? 0) },
  max: { x: Math.max(a.max.x, b.max.x), y: Math.max(a.max.y, b.max.y), z: Math.max(a.max.z ?? 0, b.max.z ?? 0) },
  casts: a.casts === true || b.casts === true
})

/** The box in the picture around one that a node has. */
function boxed({ here, frame }: Spot<unknown>, { min, max }: Extent): Bounds2 {
  if (frame) return Bounds.transform({ min, max }, frame.matrix)
  const { x, y, angle } = here as Node2D.Pose
  if (angle === 0) return { min: { x: min.x + x, y: min.y + y }, max: { x: max.x + x, y: max.y + y } }
  const c = Math.cos(angle), s = Math.sin(angle), wide = (max.x - min.x) / 2, high = (max.y - min.y) / 2
  const left = min.x + wide, top = min.y + high, midX = x + c * left - s * top, midY = y + s * left + c * top
  const w = Math.abs(c) * wide + Math.abs(s) * high, h = Math.abs(s) * wide + Math.abs(c) * high
  return { min: { x: midX - w, y: midY - h }, max: { x: midX + w, y: midY + h } }
}
/** A picture of the plane that shows this box. */
export const flatField = ({ min, max }: Bounds2): Field => (spot, extent) => {
  const at = boxed(spot, extent)
  if (!(at.min.x <= max.x && min.x <= at.max.x && at.min.y <= max.y && min.y <= at.max.y)) return "none"
  return min.x <= at.min.x && at.max.x <= max.x && min.y <= at.min.y && at.max.y <= max.y ? "all" : "part"
}

/** How much wider the map of a sun can be than its `reach`, because it goes along in whole pixels. */
const Slack = 1.07
/** Whether a ball can throw a shadow from a light onto something in view. */
function shades({ x, y, z, radius: reach, from }: Shade, at: Vec3.Vec3, radius: number, frustum: Frustum) {
  const dx = at.x - x, dy = at.y - y, dz = at.z - z, square = dx * dx + dy * dy + dz * dz
  if (!from) return square < (radius + reach) ** 2 && frustum.sphere({ x, y, z }, reach)
  const long = Math.hypot(...from), sun = { x: from[0] / long, y: from[1] / long, z: from[2] / long }
  const along = dx * sun.x + dy * sun.y + dz * sun.z, wide = reach * Slack
  if (along < -2 * wide - radius || along > 4 * wide + radius) return false
  // The map is a square. Which way it is turned does not matter for the circle around it.
  if (square - along * along > (Math.SQRT2 * wide + radius) ** 2) return false
  // The shadow goes away from the sun, so it never gets past a plane that it does not go towards.
  return frustum.planes.every(plane => plane.x * at.x + plane.y * at.y + plane.z * at.z + plane.d >= -radius
    || plane.x * sun.x + plane.y * sun.y + plane.z * sun.z < 0)
}
/** A picture of a space. It tests the ball around a box, which no turn changes. `lamps` are the lights with a shadow, in the picture, or `"unknown"`. */
export const deepField = (frustum: Frustum, lamps: () => readonly Shade[] | "unknown"): Field => ({ here }, { min, max, casts }) => {
  const { x, y, z, rotation } = here as Node3D.Pose, low = min.z ?? 0, high = max.z ?? 0
  const middle = Quat.rotate(rotation, { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (low + high) / 2 })
  const at = { x: x + middle.x, y: y + middle.y, z: z + middle.z }, radius = Math.hypot(max.x - min.x, max.y - min.y, high - low) / 2
  const depth = frustum.depth(at)
  if (depth >= radius) return "all"
  if (depth >= -radius - 1e-9) return "part"
  if (!casts) return "none"
  const all = lamps()
  return all === "unknown" || all.some(lamp => shades(lamp, at, radius, frustum)) ? "part" : "none"
}

/** The surfaces that are not there any more. */
export const closed = new WeakSet<object>()

type Tagged<T extends Drawing["_tag"]> = Extract<Drawing, { readonly _tag: T }>
const tagged = <T extends Drawing["_tag"]>(node: Live, stage: unknown, tag: T) => node.drawings.find((drawing): drawing is Tagged<T> =>
  drawing._tag === tag && drawing.by.renderer.stage === stage)
/** How far a shape reaches, when that is known and stays so. */
export const reachOf = ({ extent }: Tagged<"Shapes">, at: Seen) => extent?.fixed ? extent.now(at) as Extent | undefined : undefined
/** Whether a node or one above it is always drawn. */
export const everywhere = (node: Live, stage: Stage<any, any>): boolean =>
  traitsOf(node, stage).bounds?.box === "everywhere" || node.parent !== undefined && everywhere(node.parent, stage)

/** What a page declares that counts for a picture as a whole, each with its node. */
interface Declared {
  readonly order: readonly Live[]
  readonly cameras: readonly (readonly [Live, Tagged<"Camera">])[]
  /** Who wants to know what is in view. */
  readonly watches: readonly (readonly [Live, Tagged<"Watch">])[]
  /** What can be a light with a shadow. */
  readonly lamps: readonly (readonly [Live, Decided])[]
  /** What does not say whether there are lights in it. */
  readonly others: readonly (readonly [Live, Tagged<"Shapes">])[]
  /** The nodes with a layer somewhere below them. That is a picture of its own, so where they are says nothing about it. */
  readonly layered: ReadonlySet<Live>
}
const declared = new WeakMap<Tree, Declared>()
/** It is looked up again only after a node came or left. */
export function declaredIn(tree: Tree): Declared {
  const order = tree.nodes(), known = declared.get(tree)
  if (known?.order === order) return known
  const cameras: (readonly [Live, Tagged<"Camera">])[] = [], watches: (readonly [Live, Tagged<"Watch">])[] = []
  const lamps: (readonly [Live, Decided])[] = [], others: (readonly [Live, Tagged<"Shapes">])[] = [], layered = new Set<Live>()
  for (const node of order) for (const drawing of node.drawings) {
    if (drawing._tag === "Camera") cameras.push([node, drawing])
    if (drawing._tag === "Watch") watches.push([node, drawing])
    if (drawing._tag === "Shapes") {
      if (drawing.shade) lamps.push([node, drawing.shade])
      else others.push([node, drawing])
    }
    if (drawing._tag === "Layer") for (let at = node.parent; at && !layered.has(at); at = at.parent) layered.add(at)
  }
  const now = { order, cameras, watches, lamps, others, layered }
  declared.set(tree, now)
  return now
}

/** What stays where it is below a node, as one box, and what does not. It holds until a node comes or leaves there, or one of `outdated` says so. */
export interface Still {
  readonly extent: Extent | undefined
  /** Something in it does not say how far it reaches, so nobody knows whether it is in view. */
  readonly open: boolean
  /** The shapes that have to be asked how far they reach, because that can change, each with its node. */
  readonly asked: readonly (readonly [Live, Decided])[]
  /** Whether nodes move below it that the box does not hold. Each of them is tested by itself. */
  readonly moving: boolean
  readonly outdated: readonly (() => boolean)[]
  /** What a renderer is given while none of it is in view, and the node that is drawn first when it is. */
  kept?: { readonly nodes: readonly unknown[]; readonly first: number | undefined } | undefined
}
/** Whether a node can be somewhere else in a space than the one above it, or have another size. */
const moves = (node: Live, space: Space<any>) => node.place?.space === space || node.control?.space === space || followedOf(node) !== undefined
  || node.drawings.some(({ _tag, by }) => _tag === "Scale" && by.renderer.stage.space === space)

/** What a node said for one stage. It is looked up once, until a node comes or leaves below it. */
export interface Traits {
  readonly stage: unknown
  readonly layer: Tagged<"Layer"> | undefined
  readonly range: Tagged<"Range"> | undefined
  readonly bounds: Tagged<"Bounds"> | undefined
  readonly around: Tagged<"Around"> | undefined
  readonly items: readonly Tagged<"Item">[]
  /** Whether it is tested by itself. Any other one is a part of what is tested above it. */
  readonly apart: boolean
  still?: Still
  /** The same for another stage. */
  readonly next: Traits | undefined
}
export function traitsOf(node: Live, stage: Stage<any, any>): Traits {
  for (let one = node.traits; one; one = one.next) if (one.stage === stage) return one
  const range = tagged(node, stage, "Range"), bounds = tagged(node, stage, "Bounds")
  return node.traits = {
    stage, range, bounds, layer: layerOf(stage.space, node), around: tagged(node, stage, "Around"),
    items: node.drawings.filter((drawing): drawing is Tagged<"Item"> => drawing._tag === "Item" && drawing.by.renderer.stage === stage),
    apart: moves(node, stage.space) || bounds !== undefined || range !== undefined, next: node.traits
  }
}

export function stillOf(root: Live, stage: Stage<any, any>, at: Seen): Still {
  const traits = traitsOf(root, stage), known = traits.still
  if (known && (known.outdated.length === 0 || !known.outdated.some(changed => changed()))) return known
  let extent: Extent | undefined, open = declaredIn(root.tree).layered.has(root), moving = false
  const asked: (readonly [Live, Decided])[] = [], outdated: (() => boolean)[] = []
  const add = (own: Extent | undefined) => {
    if (own) extent = extent ? unite(extent, own) : own
    else open = true
  }
  const visit = (node: Live) => {
    const said = traitsOf(node, stage).bounds
    if (said) add(said.box === "everywhere" ? undefined : said.box)
    for (const drawing of node.drawings) {
      if (drawing.by.renderer.stage !== stage) continue
      if (drawing._tag === "Around") open ||= !said
      if (drawing._tag !== "Shapes" || said) continue
      if (!drawing.stays && drawing.extent?.fixed === false) asked.push([node, drawing.extent])
      else {
        add(drawing.stays ? undefined : reachOf(drawing, at))
        const changed = drawing.extent?.outdated?.()
        if (changed) outdated.push(changed)
      }
    }
    if (said) return
    for (const child of node.children) {
      if (moves(child, stage.space)) moving = true
      else visit(child)
    }
  }
  visit(root)
  return traits.still = { extent, open, asked, moving, outdated }
}
