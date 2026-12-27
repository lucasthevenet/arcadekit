/** Where a node of a page is drawn: what carries it, and where the game node is that it follows. */
import type { Drawing, Live, Space } from "../node/tree.js"
import { type Followed, followedBy, followedOf } from "./follow.js"

/** What a node hands to the ones below it. */
export interface Standing<P> {
  /** Where it is in its picture. */
  readonly here: P
  /** Where it is from what carries it. Without this it is at the same place. */
  readonly moved: P | undefined
  /** Where the game node followed last is in its game. */
  readonly stands: P
  /** Where the origin of that game is in the picture, as far as nothing on the page moves what follows it. */
  readonly origin: P
  readonly followed: Followed | undefined
  /** Whether the nearest control above it says where controls go. What such a one holds does not go with a game node. */
  readonly arranged: boolean
}

/** What makes a picture of its own out of what a node draws in one space. */
export const layerOf = (space: Space<any>, node: Live) => node.drawings.find((drawing): drawing is Extract<Drawing, { readonly _tag: "Layer" }> =>
  drawing._tag === "Layer" && drawing.by.renderer.stage.space === space)

export const outside = <P>({ identity }: Space<P>): Standing<P> =>
  ({ here: identity, moved: undefined, stands: identity, origin: identity, followed: undefined, arranged: false })

/** What following a game node changes for a node, whatever place it has itself. */
function step<P>(space: Space<P>, own: Followed | undefined, { here, stands, origin, followed, arranged }: Standing<P>, alpha: number) {
  if (!own) return { stands, origin, moved: undefined }
  const pose = own.pose(space, alpha), inside = followed?.match === own.match
  return {
    stands: pose, origin: inside ? origin : here, moved: arranged ? undefined : inside ? space.relative(stands, pose) : pose
  }
}
/** Where the origin of the game is in the picture of a node. A layer is a picture of its own. */
const originOf = <P>(space: Space<P>, node: Live, { stands, origin }: Pick<Standing<P>, "stands" | "origin">) =>
  layerOf(space, node) ? space.relative(stands, space.identity) : origin

/** Take the step from what is around a node to that node. The `first` one that is looked at may follow with one above it. */
export function stand<P>(space: Space<P>, node: Live, around: Standing<P>, alpha: number, first: boolean): Standing<P> | undefined {
  const own = followedOf(node) ?? (first ? followedBy(node) : undefined), followed = own ?? around.followed
  if (own && !own.drawn()) return undefined
  const stepped = step(space, own, around, alpha), { stands } = stepped, origin = originOf(space, node, stepped)
  let { moved } = stepped
  if (node.place?.space === space) {
    const placed = node.place.own() as P | undefined
    if (placed === undefined) return undefined
    moved = moved ? space.compose(moved, placed) : placed
  }
  const layer = layerOf(space, node) !== undefined, control = node.control?.space === space ? node.control : undefined
  // Nothing carries a picture of its own, so its node is at the origin of it.
  const above = layer ? space.identity : around.here, arranged = control?.arranges ?? (!layer && around.arranged)
  if (layer) moved = undefined
  if (control?.at !== undefined) moved = moved ? space.compose(moved, control.at) : control.at as P
  return { here: moved ? space.compose(above, moved) : above, moved, stands, origin, followed, arranged }
}

/** What is around a node in one space, whatever places the nodes above it have in another one. */
export function around<P>(space: Space<P>, { parent }: Live, alpha: number): Standing<P> | undefined {
  if (!parent) return outside(space)
  const above = around(space, parent, alpha)
  return above && stand(space, parent, above, alpha, false)
}

/** Where a node is in its picture, with everything that carries it, or nothing while it is nowhere. */
export function standing<P>(space: Space<P>, node: Live, alpha: number): P | undefined {
  const above = around(space, node, alpha)
  return above && stand(space, node, above, alpha, false)?.here
}

/** The same for a node that asks where it is itself. While it is nowhere, that is where the nearest one above it is. */
export function poseOn<P>(space: Space<P>, node: Live): P {
  const here = standing(space, node, node.tree.alpha)
  return here ?? (node.parent ? poseOn(space, node.parent) : space.identity)
}

/**
 * Where a node is that another one of a page knows by its number: one of the game which that one follows, or else one of
 * the page. It is in the picture of the one that asks. Nothing, when it is gone or nowhere.
 */
export function poseFrom<P>(space: Space<P>, asker: Live, id: number): P | undefined {
  const { tree } = asker, followed = followedBy(asker)
  if (!followed) {
    const node = tree.byId.get(id)
    return node && !node.freed ? standing(space, node, tree.alpha) : undefined
  }
  const pose = followed.other(space, tree.alpha, id), above = pose && around(space, asker, tree.alpha)
  if (!above) return undefined
  // The place of the asker is not read, because it can be what asks.
  return space.compose(originOf(space, asker, step(space, followedOf(asker), above, tree.alpha)), pose)
}
