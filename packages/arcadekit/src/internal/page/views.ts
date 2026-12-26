/** What a view is, whatever draws it: a class of nodes, and how one of them looks. A game never learns what draws it. */
import type * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import type { Id as PlayerId } from "../../Player.js"
import type { Seat, State } from "../kernel/records.js"
import { inOrder, type Current, type Live, type Tree, type View } from "../node/tree.js"
import type { Match, Shown, Watched } from "./match.js"

/** A class of nodes, or a contract that several of them have. */
export type Drawable = { readonly key: string } & (
  | { readonly make: (props: never) => Effect.Effect<unknown, never, any> }
  | Context.Service<any, any>
)
/** What such a node offers, which is what its view is given. */
export type Offered<T> = T extends { readonly make: (props: never) => Effect.Effect<infer Shape, never, any> } ? Shape
  : T extends Context.Service<any, infer Shape> ? Shape : never

/** What a view can ask for: the nodes above its own, and questions about the tree. */
export type Asked = Current | { readonly "~arcadekit/Node": string }

/** A session a node of a page holds, of a game or of a view of one. */
export type AnyMatch = Pick<Match, "~arcadekit/Match"> | Pick<Watched<unknown, unknown, unknown>, "~arcadekit/Match">

/** What the program has to provide for a view, such as an asset store. */
export interface Needing<out R> {
  readonly "~arcadekit/Requirements"?: (_: never) => R
}
export type NeedsOf<A> = A extends Needing<infer R> ? unknown extends R ? never : R : never

/** What every view knows beside its node. */
export interface Around<Shape = unknown> {
  /** The tick that is shown: of the page, or of the session the node is in. */
  readonly tick: number
  /** The stations of this machine, and the player each one plays. */
  readonly seats: readonly Seat<PlayerId>[]
  /**
   * Ask this node something as of the last tick that every machine agrees on. Views of a session draw what is predicted,
   * which a rollback may still change. Nothing, when the node was not there at that tick.
   */
  readonly confirmed: <A>(read: (node: Shape) => A | Effect.Effect<A, never, any>) => A | undefined
}

/** `confirmed` of one node. */
export const settledOf = (shown: Shown, node: number): Around["confirmed"] => read => {
  const found = find(shown.confirmed.game, node)
  return found && found.tree.read(found.live, read as never) as never
}

/** The commit of each session to show in place of the newest, by the path of its node. */
export type Commits = ReadonlyMap<string, State>

/** The page and every session it holds, as one beat left them. The page itself goes by the empty name. */
export interface Frame {
  readonly sources: ReadonlyMap<string, Shown>
  /** Those of the sessions that a development tool shows as they were at an earlier commit. */
  readonly past?: Commits | undefined
  /** Whether something elsewhere holds back all input, so a node only looks as if it could be used. */
  readonly inert: (source: string, node: number) => boolean
}

/** One node of one tree of a frame. */
export interface Spot {
  readonly source: string
  readonly node: number
}
export const nameOf = ({ source, node }: Spot) => `${source}#${node}`

/** Go to a commit and find a node in it. Nothing, when it is not in the tree then. */
export function find(game: View<unknown> | undefined, node: number): { readonly tree: Tree; readonly live: Live } | undefined {
  const tree = game?.tree.lease(game), live = tree?.byId.get(node)
  return tree && live && !live.freed && live.shape ? { tree, live } : undefined
}

/** The root of a session's game, when there is one to draw. */
export function rootOf(frame: Frame, source: string): Spot | undefined {
  const game = frame.sources.get(source)?.now.game
  return game && { source, node: game.tree.lease(game).root.id }
}

let depth = 0
/** Whether a view draws right now. A view that is made then is a new one on every draw. */
export const drawing = () => depth > 0
/** Run a view. */
export function draw<A>(view: () => A): A {
  depth++
  try { return view() } finally { depth-- }
}

/** The nodes that a list of views draws, from one node down. `nested` stops at the first one on each way down. */
export function placed<V extends { readonly type: string }>(
  tree: Tree, from: Live, views: readonly V[], nested: boolean
): readonly { readonly live: Live; readonly view: V }[] {
  const byType = new Map<string, V[]>()
  for (const view of views) byType.set(view.type, [...byType.get(view.type) ?? [], view])
  const shown = (live: Live) => (byType.get(live.kind.key) ?? []).map(view => ({ live, view }))
  if (!nested) return inOrder(tree, from === tree.root ? undefined : from).flatMap(shown)
  const down = (live: Live): ReturnType<typeof shown> => live.freed ? [] : live.children.flatMap(child => {
    if (child.freed) return []
    const own = shown(child)
    return own.length > 0 ? own : down(child)
  })
  return down(from)
}
