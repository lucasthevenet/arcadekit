/**
 * Which node is nearest, among those that asked to be found. Everybody gets the answer for the last commit, so it does
 * not matter who moved first in this tick. Where a node stood then is in what the tree saved of it, which a rollback
 * brings back. So nothing here is part of a checkpoint.
 */
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import { magnitude } from "../../math/internal.js"
import { type Box, bvh, type Leaf, type Point, type Search } from "../../spatial/search.js"
import { type Ref, refOf } from "./cell.js"
import { poseOf, stood } from "./place.js"
import { inside } from "./routing.js"
import { plain } from "./time.js"
import { actor, Current, type Live, Making, pathOf, rest, type Saved, type Space, type Tree } from "./tree.js"

export interface Near<out Shape, out P> {
  readonly node: Ref
  /** What the node offers, as `Node.part` gives it. */
  readonly part: Shape
  /** Where it was after the last tick. */
  readonly pose: P
  /** How far its edge is from the node that asks. Zero inside. */
  readonly distance: number
}

interface Member<P> extends Leaf {
  /** The node that declared it, which can be a mode. A rollback can make that node again, so this is its id. */
  readonly id: number
  readonly pose: P
  readonly center: Point
  readonly radius: number
}

interface Crowd<P> {
  readonly members: Member<P>[]
  asked: number
  tree?: Search<Member<P>>
}

/** From this many questions about one commit on, a tree costs less than reading the list each time (measured). */
const Many = 100

/**
 * How much of a number can be lost where a distance is worked out. The box of a member is larger by that, and a box counts
 * as nearer by it, so the tree never leaves out somebody whom reading the list would find. A rollback can ask the one
 * where the first time asked the other.
 */
const Lost = 2 ** -46

const scan = <L extends Leaf>(leaves: readonly L[]): Search<L> => (_, distance, limit, visit) => {
  for (const leaf of leaves) {
    const d = distance(leaf)
    if (d <= limit) limit = visit(leaf, d)
  }
}

export function nearby<P>(dimensions: 2 | 3, space: Space<P>, coordinates: (pose: P) => Point) {
  const name = `Spatial${dimensions}D`
  /** The members of the last commit that somebody asked about, by class. The root of a commit is the same object as long as it is that commit. */
  const known = new WeakMap<Tree, { readonly root: Saved; readonly crowds: ReadonlyMap<string, Crowd<P>> }>()

  function crowdsOf(tree: Tree): ReadonlyMap<string, Crowd<P>> {
    const root = tree.root.last
    if (!root) return new Map()
    const found = known.get(tree)
    if (found?.root === root) return found.crowds
    const crowds = new Map<string, Crowd<P>>()
    // Those that end in this tick are still here, and those that joined in it were not saved yet.
    const nodes = [...tree.byId.values()].filter(node => node.last && node.parts.has(name)).sort((a, b) => a.id - b.id)
    for (const node of nodes) {
      const pose = stood(node, space), radius = node.parts.get(name) as number
      if (pose === undefined) {
        throw new TypeError(`${pathOf(node)} is a member of ${name} without a place. Give it Node${dimensions}D.place or a body`)
      }
      const center = coordinates(pose)
      if (!center.every(Number.isFinite)) throw new RangeError(`${pathOf(node)} is at ${center.slice(0, dimensions).join(", ")}, which is no place`)
      const [x, y, z] = center, wide = radius + (Math.abs(x) + Math.abs(y) + Math.abs(z) + radius) * Lost, type = actor(node).kind.key
      const crowd = crowds.get(type) ?? { members: [], asked: 0 }
      crowds.set(type, crowd)
      crowd.members.push({
        at: crowd.members.length, id: node.id, pose, center, radius,
        min: [x - wide, y - wide, z - wide], max: [x + wide, y + wide, z + wide]
      })
    }
    known.set(tree, { root, crowds })
    return crowds
  }

  const member = ({ radius = 0 }: { readonly radius?: number } = {}): Effect.Effect<void, never, Making> => Effect.map(Making, node => {
    if (node.tree.page) throw new TypeError(`${pathOf(node)} is part of a page, and ${name}.member is for a game`)
    if (node.parts.has(name)) throw new TypeError(`${pathOf(node)} is a member of ${name} already`)
    if (!Number.isFinite(radius) || radius < 0) throw new RangeError("Expected a nonnegative finite radius")
    node.parts.set(name, radius)
  })

  /** The nearest member around a node, or the first one found there when `any` will do. */
  function find(asker: Live, type: { readonly key: string }, within: number, any: boolean) {
    const tree = rest(asker)
    if (tree.page) throw new TypeError(`${pathOf(asker)} is part of a page, and ${name}.${any ? "within" : "nearest"} is for a game. Read what a node of the game offers`)
    const crowd = crowdsOf(tree).get(type.key)
    if (!crowd) return undefined
    const [x, y, z] = coordinates(poseOf(actor(asker), space))
    const search = crowd.asked++ < Many ? scan(crowd.members) : crowd.tree ??= bvh(crowd.members)
    const distance = (box: Box | Member<P>) => "radius" in box
      ? Math.max(0, magnitude(box.center[0] - x, box.center[1] - y, box.center[2] - z) - box.radius)
      : magnitude(Math.max(0, box.min[0] - x, x - box.max[0]), Math.max(0, box.min[1] - y, y - box.max[1]), Math.max(0, box.min[2] - z, z - box.max[2])) * (1 - Lost)
    let best: { readonly member: Member<P>; readonly node: Live; readonly distance: number } | undefined
    search(undefined, distance, within, (member, d) => {
      const limit = best?.distance ?? within
      if (best && d === limit && member.at > best.member.at) return limit
      const node = tree.byId.get(member.id)
      // What carries the asker is no answer either: the gun of an enemy looks for another one.
      if (!node || node.freed || inside(asker, actor(node))) return limit
      best = { member, node: actor(node), distance: d }
      // Nothing is nearer than this, so the search ends.
      return any ? -1 : d
    })
    return best
  }
  const far = (distance: number) => {
    if (!(distance >= 0)) throw new RangeError("Expected a nonnegative distance")
  }

  const nearest = (type: { readonly key: string }, within = Infinity): Effect.Effect<Option.Option<Near<unknown, P>>, never, Current> =>
    Effect.map(Current, asker => {
      far(within)
      return Option.map(Option.fromUndefinedOr(find(asker, type, within, false)), ({ member, node, distance }) =>
        Object.freeze({ node: refOf(node), part: node.shape!.of, pose: member.pose, distance }))
    })

  const within = (type: { readonly key: string }, distance: number): Effect.Effect<boolean, never, Current> => {
    far(distance)
    const holds = (asker: Live) => find(asker, type, distance, true) !== undefined
    const asked = Effect.map(Current, holds)
    plain.set(asked, holds)
    return asked
  }

  return { member, nearest, within }
}
