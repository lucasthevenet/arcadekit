/** Where the nodes of one commit are. */
import type { Space, View } from "../node/tree.js"

export interface Stood<P> {
  readonly type: string
  readonly pose: P
  /** Whether it, or what carries it, is nowhere now, so that nothing of it is drawn. */
  readonly nowhere: boolean
}
const stood = new WeakMap<object, Map<Space<any>, ReadonlyMap<number, Stood<any>>>>()

/** Where every node of one commit is. It is worked out once, while the tree is at that commit. */
export function posesOf<P>(view: View<unknown>, space: Space<P>): ReadonlyMap<number, Stood<P>> {
  const known = stood.get(view.image) ?? new Map<Space<any>, ReadonlyMap<number, Stood<any>>>()
  stood.set(view.image, known)
  const found = known.get(space)
  if (found) return found
  const poses = new Map<number, Stood<P>>()
  const outside = { pose: space.identity, nowhere: false }
  // A page has only the state it is in, so where it was drawn before this tick is all there is of the last one.
  for (const node of view.tree.page && view.image !== view.tree.image ? [] : view.tree.lease(view).nodes()) {
    const { place, parent, kind } = node, carried = parent ? poses.get(parent.id)! : outside
    const own = (place?.space === space ? place.own() : space.identity) as P | undefined
    const pose = own === undefined || place?.space !== space ? carried.pose : place.free ? own : space.compose(carried.pose, own)
    poses.set(node.id, { type: kind.key, pose, nowhere: carried.nowhere || own === undefined })
  }
  known.set(space, poses)
  return poses
}
