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

/** Whether what a node draws is a picture of its own. */
export const isPicture = (node: Live) => node.drawings.some(({ _tag }) => _tag === "Layer")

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
  return isPicture(node) ? { here: space.identity, moved: undefined, stands, followed }
    : { here: moved ? space.compose(around.here, moved) : around.here, moved, stands, followed }
}

/** Where a node is in its picture, with everything that carries it, or nothing while it is nowhere. */
export function standing<P>(space: Space<P>, node: Live, alpha: number): P | undefined {
  const above = (at: Live): Standing<P> | undefined => {
    const around = at.parent ? above(at.parent) : outside(space)
    return around && stand(space, at, around, alpha, false)
  }
  return above(node)?.here
}
