/** Where the players of a match are in space. */
import type { Vec3 } from "../../math/Vec3.js"
import { space } from "../../Node3D.js"
import { stood } from "./place.js"
import { held, type Tree, type View } from "./tree.js"

interface Standing {
  readonly player: string
  readonly at: Vec3
}
const known = new WeakMap<View<unknown>, readonly Standing[]>()
/** Each branch of a player that has a place, at the first node of it with one. It is worked out once for a commit. */
export function playersIn(tree: Tree): readonly Standing[] {
  const found = tree.at && known.get(tree.at)
  if (found) return found
  const all = [...held(tree.root)].flatMap((top): readonly Standing[] => {
    if (!top.owner) return []
    const first = [...held(top)].find(({ place }) => place?.space === space), at = first && stood(first, space)
    return at ? [{ player: top.owner.id, at }] : []
  })
  if (tree.at) known.set(tree.at, all)
  return all
}
