/**
 * Drawing a tree of nodes. A renderer view gives each class of node a view of its own, and the tree says what there is to
 * draw, where and in which order. The simulation never learns what draws it.
 */
import type * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import type { Adapter, Content, Size } from "../../browser/Renderer.js"
import type { Seat } from "../kernel/screen.js"
import type { Ref } from "./cell.js"
import { type Current, type Live, type Space, View } from "./tree.js"

/** What the view of one node is given: the renderer's vocabulary, and where this node is. */
export type NodeHelper<H, P> = H & Placing<P> & {
  /**
   * Where the node is in the game, between the last two ticks. A renderer that can place what a view returns has done so
   * already, and then a view draws around its own origin.
   */
  readonly pose: P
  /** Where the display is between the previous tick and this one. */
  readonly alpha: number
  readonly tick: number
  /** The logical size of the surface. */
  readonly size: Size
  /** The stations of this machine and the player each one plays. */
  readonly seats: readonly Seat[]
}

interface Placing<P> {
  /** Where another node is, between the last two ticks. Nothing, once it is gone. */
  readonly poseOf: (node: Ref) => P | undefined
}

/** What the view of a whole game is given beside the rest. */
export interface Nodes<N, H, P> extends Placing<P> {
  /**
   * Draw every node that has a view in this list, in tree order. Call it more than once for more than one layer, such as
   * shadows under everything.
   */
  readonly nodes: (...views: readonly NodeView<H, N>[]) => readonly N[]
}

/** A class of nodes with a view for one renderer. */
export interface NodeView<in H, out N> {
  readonly type: string
  readonly view: (h: H & never, node: never) => Content<N> | Effect.Effect<Content<N>, never, any>
}

/** A class of nodes, or a contract that several of them have. */
export type Drawable = { readonly key: string; readonly "~arcadekit/Node"?: never } & (
  | { readonly make: (props: never) => Effect.Effect<unknown, never, any> }
  | Context.Service<any, any>
)
export type Offered<T> = T extends { readonly make: (props: never) => Effect.Effect<infer Shape, never, any> } ? Shape
  : T extends Context.Service<any, infer Shape> ? Shape : never

/** What the view of a node can ask for: the nodes above it, and questions about the game. */
export type Asked = Current | { readonly "~arcadekit/Node": string }

interface Stood<P> {
  readonly type: string
  readonly pose: P
}
const stood = new WeakMap<View<unknown>, Map<Space<any>, ReadonlyMap<number, Stood<any>>>>()

/** Where every node of one commit is. It is worked out once, while the tree is at that commit. */
function posesOf<P>(view: View<unknown>, space: Space<P>): ReadonlyMap<number, Stood<P>> {
  const known = stood.get(view) ?? new Map<Space<any>, ReadonlyMap<number, Stood<any>>>()
  stood.set(view, known)
  const found = known.get(space)
  if (found) return found
  const poses = new Map<number, Stood<P>>()
  const above = (node: Live | undefined): P => node ? poses.get(node.id)!.pose : space.identity
  for (const node of view.tree.lease(view).nodes()) {
    const { place, parent, kind, cells } = node, carried = above(parent)
    const pose = place?.space !== space ? carried
      : place.free ? cells[place.cell] as P : space.compose(carried, cells[place.cell] as P)
    poses.set(node.id, { type: kind.key, pose })
  }
  known.set(space, poses)
  return poses
}

/** What a game's view needs of the frame it draws. */
export interface Drawn {
  readonly world: unknown
  readonly previous: unknown
  readonly alpha: number
  readonly tick: number
  readonly size: Size
  readonly seats: readonly Seat[]
}

/** `h.nodes` and `h.poseOf` for one frame of a game made of nodes. */
export function drawing<H, N, F, P>(
  { draw, nodes: how }: Adapter<H, N, F, P>, { world, previous, alpha, tick, size, seats }: Drawn
): Nodes<N, H, P> | undefined {
  if (!(world instanceof View)) return undefined
  if (!how) throw new TypeError("This renderer cannot draw nodes. It has no `nodes` in Renderer.define")
  const { space, place } = how
  let layers = 0
  const between = (id: number): P | undefined => {
    const now = posesOf(world, space).get(id)
    const before = previous instanceof View ? posesOf(previous, space).get(id) : undefined
    // After a correction the same number can name another node.
    return now && (before?.type === now.type ? space.lerp(before.pose, now.pose, alpha) : now.pose)
  }
  const poseOf = (ref: Ref) => between(ref.node)
  return {
    poseOf,
    nodes(...views) {
      const tree = world.tree.lease(world), layer = layers++
      const byType = new Map<string, readonly NodeView<H, N>[]>()
      for (const view of views) byType.set(view.type, [...byType.get(view.type) ?? [], view])
      return tree.nodes().flatMap(node => (byType.get(node.kind.key) ?? []).flatMap((view, nth): readonly N[] => {
        const pose = between(node.id)!
        const h = Object.assign(Object.create(draw as object) as object, { pose, poseOf, alpha, tick, size, seats })
        const content = tree.read(node, shape => view.view(h as never, shape)) as Content<N>
        const drawn = (Array.isArray(content) ? content : [content]).filter(one => one !== null && one !== undefined) as N[]
        const key = `${layer}.${nth}/${node.id}`
        if (drawn.length === 0) return []
        return place ? [place(key, pose, drawn)]
          : drawn.map(one => ({ ...one, key: `${key}/${(one as N & { readonly key: string }).key}` }))
      }))
    }
  }
}
