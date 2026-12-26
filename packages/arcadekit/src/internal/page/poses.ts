/** Where the nodes of a game are. */
import type { Space, View } from "../node/tree.js"

export interface Stood<P> {
  readonly type: string
  readonly pose: P
}
const stood = new WeakMap<object, Map<Space<any>, ReadonlyMap<number, Stood<any>>>>()

/** Where every node of one commit of a game is. It is worked out once, while the tree is at that commit. */
export function posesOf<P>(view: View<unknown>, space: Space<P>): ReadonlyMap<number, Stood<P>> {
  const known = stood.get(view.image) ?? new Map<Space<any>, ReadonlyMap<number, Stood<any>>>()
  stood.set(view.image, known)
  const found = known.get(space)
  if (found) return found
  const poses = new Map<number, Stood<P>>()
  for (const { id, place, parent, kind } of view.tree.lease(view).nodes()) {
    const carried = parent ? poses.get(parent.id)!.pose : space.identity
    const own = place?.space === space ? place.own() as P : undefined
    poses.set(id, { type: kind.key, pose: own === undefined ? carried : place!.free ? own : space.compose(carried, own) })
  }
  known.set(space, poses)
  return poses
}
