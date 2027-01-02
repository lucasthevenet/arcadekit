/** Where a node of a page is drawn: what carries it, and where the game node is that it follows. */
import * as Option from "effect/Option"
import * as Mat3 from "../../math/Mat3.js"
import * as Vec2 from "../../math/Vec2.js"
import type * as Node2D from "../../Node2D.js"
import { seenAt } from "../node/place.js"
import type { Live, Places, Space } from "../node/tree.js"
import { type Followed, followedBy, followedOf } from "./follow.js"
import { type Drawing, pagedOf } from "./paged.js"

/** How a node gets into its picture when something scales it, which only happens in the plane. */
export interface Frame {
  /** What each of its points goes through. It says all, and the pose only where the node is and which way it points. */
  readonly matrix: Mat3.Mat3
  /** How far it is turned without what a scale does to that. A side that is mirrored turns the other way. */
  readonly turn: number
}
/** Where something is in a picture. */
export interface Spot<P> {
  /** Where its origin is, and which way its x axis points there. */
  readonly here: P
  /** Without this nothing scales it, and `here` says all. */
  readonly frame: Frame | undefined
}

/** How much of a surface something covers for one unit of it. Below zero it is mirrored. */
export const areaOf = (m: Mat3.Mat3) => m[0] * m[4] - m[1] * m[3]
const matrixOf = (pose: unknown) => {
  const { x, y, angle } = pose as Node2D.Pose
  return Mat3.compose(Vec2.make(x, y), angle)
}
function framed<P>(matrix: Mat3.Mat3, turn: number): Spot<P> {
  // An axis without any length points where it did before. The rounding of a turn can leave a trace of one.
  const angle = Math.hypot(matrix[0], matrix[1]) < 1e-12 ? turn : Math.atan2(matrix[1], matrix[0])
  return { here: { x: matrix[6], y: matrix[7], angle } satisfies Node2D.Pose as P, frame: { matrix, turn } }
}
/** Where something is that is seen from a spot. */
export function through<P>(space: Space<P>, { here, frame }: Spot<P>, own: P): Spot<P> {
  if (!frame) return { here: space.compose(here, own), frame }
  const { angle } = own as Node2D.Pose
  return framed(Mat3.multiply(frame.matrix, matrixOf(own)), frame.turn + (areaOf(frame.matrix) < 0 ? -angle : angle))
}
const turned = <P>(pose: P, by: number): P => ({ ...pose, angle: (pose as Node2D.Pose).angle + by })
/**
 * Where something leaves a spot from, and turned so that what goes `toward` an angle there goes the way that this is drawn.
 * One turn cannot say that for every angle, because a mirror takes right to left and up to up.
 */
export function leaving<P>(space: Space<P>, spot: Spot<P>, own: P, toward: number): P {
  return spot.frame ? turned(through(space, spot, turned(own, toward)).here, -toward) : space.compose(spot.here, own)
}
/** A matrix in the plane that goes on from a pose. */
export const bend = (matrix: Mat3.Mat3, moved: unknown, scale: Mat3.Mat3 | undefined): Mat3.Mat3 => {
  const all = moved ? Mat3.multiply(matrix, matrixOf(moved)) : matrix
  return scale ? Mat3.multiply(all, scale) : all
}

/** What scales a node itself, in the order in which it was said. */
function scaleOf(space: Space<any>, node: Live, drawings: readonly Drawing[]): Mat3.Mat3 | undefined {
  let all: Mat3.Mat3 | undefined
  for (const drawing of drawings) {
    if (drawing._tag !== "Scale" || drawing.by.renderer.stage.space !== space) continue
    const own = drawing.own(node)
    if (own) all = all ? Mat3.multiply(all, own) : own
  }
  return all
}

/** What a node hands to the ones below it. */
export interface Standing<P> extends Spot<P> {
  /** Where it is before its own scale. */
  readonly carried: Spot<P>
  /** Its own scale, which comes after `moved`. */
  readonly scale: Mat3.Mat3 | undefined
  /** Where it is from what carries it. Without this it is at the same place. */
  readonly moved: P | undefined
  /** Where the game node followed last is in its game. */
  readonly stands: P
  /** Where the origin of that game is in the picture, as far as nothing on the page moves what follows it. */
  readonly origin: Spot<P>
  readonly followed: Followed | undefined
  /** Whether the nearest control above it says where controls go. What such a one holds does not go with a game node. */
  readonly arranged: boolean
  /** What makes a picture of its own out of what it draws, if anything does. */
  readonly layer: Layer | undefined
}

/** What makes a picture of its own out of what a node draws in one space. */
type Layer = Extract<Drawing, { readonly _tag: "Layer" }>
const layerIn = (space: Space<any>, drawings: readonly Drawing[]) => drawings.find((drawing): drawing is Layer =>
  drawing._tag === "Layer" && drawing.by.renderer.stage.space === space)
export const layerOf = (space: Space<any>, node: Live) => layerIn(space, pagedOf(node).drawings)

export const outside = <P>({ identity }: Space<P>): Standing<P> =>
  ({
    here: identity, frame: undefined, carried: { here: identity, frame: undefined }, scale: undefined, moved: undefined, stands: identity,
    origin: { here: identity, frame: undefined }, followed: undefined, arranged: false, layer: undefined
  })

/** What following a game node changes for a node, whatever place it has itself. */
function step<P>(space: Space<P>, own: Followed | undefined, { here, frame, stands, origin, followed, arranged }: Standing<P>, alpha: number) {
  if (!own) return { stands, origin, moved: undefined }
  const pose = own.pose(space, alpha), inside = followed?.match === own.match
  return {
    stands: pose, origin: inside ? origin : { here, frame }, moved: arranged ? undefined : inside ? space.relative(stands, pose) : pose
  }
}
/** Where the origin of the game is in the picture of a node. A layer is a picture of its own. */
const originOf = <P>(space: Space<P>, layer: boolean, { stands, origin }: Pick<Standing<P>, "stands" | "origin">): Spot<P> =>
  layer ? { here: space.relative(stands, space.identity), frame: undefined } : origin

/** Take the step from what is around a node to that node. The `first` one that is looked at may follow with one above it. */
export function stand<P>(space: Space<P>, node: Live, around: Standing<P>, alpha: number, first: boolean): Standing<P> | undefined {
  const own = followedOf(node) ?? (first ? followedBy(node) : undefined), followed = own ?? around.followed
  if (own && !own.drawn()) return undefined
  // Every node of a picture comes through here in each frame, so what the page keeps for it is looked up once.
  const { drawings, control: laid } = pagedOf(node), layer = layerIn(space, drawings)
  const stepped = step(space, own, around, alpha), { stands } = stepped, origin = originOf(space, layer !== undefined, stepped)
  let { moved } = stepped
  if (node.place?.space === space) {
    const placed = node.place.own() as P | undefined
    if (placed === undefined) return undefined
    moved = moved ? space.compose(moved, placed) : placed
  }
  const control = laid?.space === space ? laid : undefined
  // Nothing carries a picture of its own or scales it, so its node is at the origin of it.
  const above: Spot<P> = layer ? { here: space.identity, frame: undefined } : around, arranged = control?.arranges ?? (!layer && around.arranged)
  if (layer) moved = undefined
  if (control?.at !== undefined) moved = moved ? space.compose(moved, control.at) : control.at as P
  const carried = moved ? through(space, above, moved) : above, scale = node.place?.asking ? undefined : scaleOf(space, node, drawings), { here, frame } = carried
  const spot = scale ? framed<P>(Mat3.multiply(frame?.matrix ?? matrixOf(here), scale), frame?.turn ?? (here as Node2D.Pose).angle) : { here, frame }
  return { ...spot, carried, scale, moved, stands, origin, followed, arranged, layer }
}

/** What is around a node in one space, whatever places the nodes above it have in another one. */
export function around<P>(space: Space<P>, { parent }: Live, alpha: number): Standing<P> | undefined {
  if (!parent) return outside(space)
  const above = around(space, parent, alpha)
  return above && stand(space, parent, above, alpha, false)
}

/** Where a node is in its picture, with everything that carries and scales it, or nothing while it is nowhere. */
export function spotted<P>(space: Space<P>, node: Live, alpha: number): Standing<P> | undefined {
  const above = around(space, node, alpha)
  return above && stand(space, node, above, alpha, false)
}
/** The same as a pose. */
export const standing = <P>(space: Space<P>, node: Live, alpha: number): P | undefined => spotted(space, node, alpha)?.here

/** Where a node looks from. A scale moves that, and does not turn it over. */
export function viewpoint<P>(space: Space<P>, node: Live, alpha: number): P | undefined {
  const spot = spotted(space, node, alpha)
  return spot?.frame ? { ...spot.here, angle: spot.frame.turn } : spot?.here
}

/** The same for a node that asks where it is itself. While it is nowhere, that is where the nearest one above it is. */
function spotOn<P>(space: Space<P>, node: Live): Spot<P> {
  const spot = spotted(space, node, node.tree.alpha)
  return spot ?? (node.parent ? spotOn(space, node.parent) : { here: space.identity, frame: undefined })
}

/** A point as it is seen from a spot. Nothing, while that has no size. */
function seenFrom(space: Space<Node2D.Pose>, { here, frame }: Spot<Node2D.Pose>, point: Vec2.Vec2): Vec2.Vec2 | undefined {
  if (frame) return Option.getOrUndefined(Option.map(Mat3.inverse(frame.matrix), back => Mat3.transformPoint(back, point)))
  return seenAt(space, here, point)
}

/**
 * Where a node is that another one of a page knows by its number: one of the game which that one follows, or else one of
 * the page. It is in the picture of the one that asks. Nothing, when it is gone or nowhere.
 */
function poseFrom<P>(space: Space<P>, asker: Live, id: number): P | undefined {
  const { tree } = asker, followed = followedBy(asker)
  if (!followed) {
    const node = tree.find(id)
    return node ? standing(space, node, tree.alpha) : undefined
  }
  const pose = followed.other(space, tree.alpha, id), above = pose && around(space, asker, tree.alpha)
  if (!above) return undefined
  // The place of the asker is not read, because it can be what asks.
  return through(space, originOf(space, layerOf(space, asker) !== undefined, step(space, followedOf(asker), above, tree.alpha)), pose).here
}

/** What a page tells the tree of this, which only knows where the nodes of a game are. */
export const places: Places = {
  here: (space, node) => spotOn(space, node).here,
  other: poseFrom,
  seen: (space, node, point) => seenFrom(space, spotOn(space, node), point)
}
