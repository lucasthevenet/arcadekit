/** Where a node of a page is drawn: what carries it, and where the game node is that it follows. */
import type { Live, Space } from "../node/tree.js"
import { type Followed, followedBy, followedOf } from "./follow.js"

/** What a node hands to the ones below it. */
export interface Standing<P> {
  /** Where it is in its picture. */
  readonly here: P
  /** Where it is from what carries it. Without this it is at the same place. */
  readonly moved: P | undefined
  /** Where the game node followed last is in its game. */
  readonly stands: P
  readonly followed: Followed | undefined
}

/** What makes a picture of its own out of what a node draws in one space. */
export const layerOf = (space: Space<any>, node: Live) =>
  node.drawings.find(({ _tag, by }) => _tag === "Layer" && by.renderer.stage.space === space)

export const outside = <P>({ identity }: Space<P>): Standing<P> =>
  ({ here: identity, moved: undefined, stands: identity, followed: undefined })

/** Take the step from what is around a node to that node. The `first` one that is looked at may follow with one above it. */
export function stand<P>(space: Space<P>, node: Live, around: Standing<P>, alpha: number, first: boolean): Standing<P> | undefined {
  const holder = around.followed, own = followedOf(node) ?? (first ? followedBy(node) : undefined), followed = own ?? holder
  let { stands } = around, moved: P | undefined
  if (own) {
    const pose = own.pose(space, alpha)
    moved = holder && holder.match === own.match ? space.relative(stands, pose) : pose
    stands = pose
  }
  if (node.place?.space === space) {
    const placed = node.place.own() as P | undefined
    if (placed === undefined) return undefined
    moved = moved ? space.compose(moved, placed) : placed
  }
  // Nothing carries a picture of its own, so its node is at the origin of it.
  return layerOf(space, node) ? { here: space.identity, moved: undefined, stands, followed }
    : { here: moved ? space.compose(around.here, moved) : around.here, moved, stands, followed }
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
