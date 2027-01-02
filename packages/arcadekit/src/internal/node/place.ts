/** Where nodes are: each relative to its parent, or by itself when it is a body. */
import * as Effect from "effect/Effect"
import * as Vec2 from "../../math/Vec2.js"
import type { Pose } from "../../Node2D.js"
import { cellOf, type Ref, type State } from "./cell.js"
import type { Deferred, OnPage } from "../../Node.js"
import { actor, answering, Current, type Live, Making, pageOf, pathOf, recall, rest, type Space, valueOf } from "./tree.js"

export interface Placed<P> {
  /** Put this node somewhere, relative to the nearest node above that is somewhere. */
  readonly place: (at: P) => Effect.Effect<State<P>, never, Making>
  /** Put this node where `pose` says, each time it is asked. */
  readonly bind: <R>(pose: Effect.Effect<P | undefined, never, R>) => Effect.Effect<void, never, Making | OnPage | Deferred<R>>
  /** Where this node is, with everything that carries it. */
  readonly pose: Effect.Effect<P, never, Current>
  /** Where another node is, or nothing when it is gone. */
  readonly poseOf: (ref: Ref) => Effect.Effect<P | undefined, never, Current>
}

function open(node: Live) {
  if (node.kind.mode) {
    throw new TypeError(`${pathOf(node)} is a mode, which is where its node is. ` +
      "Place the node itself, or give what the mode adds a node of its own")
  }
  if (node.place) throw new TypeError(`${pathOf(node)} has a place already. A body has one, so give a part of it a node of its own`)
}

export function placeOf<P>(node: Live, space: Space<P>, at: P, free: boolean) {
  open(node)
  const cell = cellOf(node, at)
  const own = () => {
    recall(node, cell.at)
    return valueOf(node, cell.at)
  }
  node.place = { space, own, cell: cell.at, free }
  return cell
}

/** Where a node is, seen from outside. */
export function poseOf<P>(node: Live | undefined, space: Space<P>): P {
  if (!node) return space.identity
  const { place } = node
  if (place?.space !== space) return poseOf(node.parent, space)
  const own = place.own() as P | undefined
  if (own !== undefined && place.free) return own
  const above = poseOf(node.parent, space)
  if (own === undefined) return above
  // Most nodes of a game are in nothing that has a place, and then where they are is what they say.
  return above === space.identity && place.cell !== undefined ? own : space.compose(above, own)
}

/** Where a node stood at the last commit. Nothing, if neither it nor a node above has a place of this dimension. */
export function stood<P>(node: Live, space: Space<P>): P | undefined {
  const { place, parent } = node, own = place?.space === space ? node.last!.cells[place.cell!] as P : undefined
  if (own !== undefined && place!.free) return own
  const above = parent && stood(parent, space)
  return own === undefined ? above : space.compose(above ?? space.identity, own)
}

export const placed = <P>(space: Space<P>): Placed<P> => ({
  place: at => Effect.map(Making, node => placeOf(node, space, at, false)),
  bind: pose => Effect.map(Making, node => {
    pageOf(node)
    open(node)
    const place: Live["place"] & {} = {
      space, own: () => answering(place, () => node.tree.read(node, () => pose as Effect.Effect<P | undefined>), space.identity), cell: undefined, free: false
    }
    node.place = place
  }) as never,
  pose: Effect.map(Current, node => {
    const { page } = rest(node)
    return page ? page.places.here(space, actor(node)) : poseOf(actor(node), space)
  }),
  poseOf: ref => Effect.map(Current, asker => {
    const tree = rest(asker)
    if (tree.page) return tree.page.places.other(space, asker, ref.node)
    const node = tree.find(ref.node)
    return node && poseOf(node, space)
  })
})

/** A point as it is seen from a pose. */
export function seenAt(space: Space<Pose>, here: Pose, point: Vec2.Vec2): Vec2.Vec2 {
  const { x, y } = space.relative(here, { x: point.x, y: point.y, angle: 0 })
  return Vec2.make(x, y)
}

/** A point as the node that asks sees it, or nothing while that has no size. */
export const localTo = (space: Space<Pose>, point: Vec2.Vec2): Effect.Effect<Vec2.Vec2 | undefined, never, Current> => Effect.map(Current, node => {
  const { page } = rest(node)
  return page ? page.places.seen(space, actor(node), point) : seenAt(space, poseOf(actor(node), space), point)
})
