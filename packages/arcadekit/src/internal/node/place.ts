/** Where nodes are: each relative to its parent, or by itself when it is a body. */
import * as Effect from "effect/Effect"
import { cellOf, type State } from "./cell.js"
import { Current, type Live, Making, pathOf, rest, type Space } from "./tree.js"

export interface Placed<P> {
  /** Put this node somewhere, relative to the nearest node above that is somewhere. */
  readonly place: (at: P) => Effect.Effect<State<P>, never, Making>
  /** Where this node is in the game, with everything that carries it. */
  readonly pose: Effect.Effect<P, never, Current>
}

export function placeOf<P>(node: Live, space: Space<P>, at: P, free: boolean) {
  if (node.place) throw new TypeError(`${pathOf(node)} has a place already. A body has one, so give a part of it a node of its own`)
  const cell = cellOf(node, at)
  node.place = { space, cell: cell.at, free }
  return cell
}

/** Where a node is, seen from outside. */
export function poseOf<P>(node: Live | undefined, space: Space<P>): P {
  if (!node) return space.identity
  const { place } = node
  if (place?.space !== space) return poseOf(node.parent, space)
  const own = node.cells[place.cell] as P
  return place.free ? own : space.compose(poseOf(node.parent, space), own)
}

export const placed = <P>(space: Space<P>): Placed<P> => ({
  place: at => Effect.map(Making, node => placeOf(node, space, at, false)),
  pose: Effect.map(Current, node => (rest(node), poseOf(node, space)))
})
