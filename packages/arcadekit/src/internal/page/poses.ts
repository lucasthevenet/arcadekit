/** Where the nodes of one commit are. */
import type { Live, Space, View } from "../node/tree.js"

export interface Stood<P> {
  readonly type: string
  readonly pose: P
}
const stood = new WeakMap<object, Map<Space<any>, ReadonlyMap<number, Stood<any>>>>()

/** Where every node of one commit is. It is worked out once, while the tree is at that commit. */
export function posesOf<P>(view: View<unknown>, space: Space<P>): ReadonlyMap<number, Stood<P>> {
  const known = stood.get(view.image) ?? new Map<Space<any>, ReadonlyMap<number, Stood<any>>>()
  stood.set(view.image, known)
  const found = known.get(space)
  if (found) return found
  const poses = new Map<number, Stood<P>>()
  const above = (node: Live | undefined): P => node ? poses.get(node.id)!.pose : space.identity
  // A page has only the state it is in, so where it was drawn before this tick is all there is of the last one.
  for (const node of view.tree.page && view.image !== view.tree.image ? [] : view.tree.lease(view).nodes()) {
    const { place, parent, kind, cells } = node, carried = above(parent)
    const pose = place?.space !== space ? carried
      : place.free ? cells[place.cell] as P : space.compose(carried, cells[place.cell] as P)
    poses.set(node.id, { type: kind.key, pose })
  }
  known.set(space, poses)
  return poses
}
