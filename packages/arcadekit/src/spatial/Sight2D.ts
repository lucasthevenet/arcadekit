/**
 * Who is near something in the plane, and who can see it. `Known.only` takes the answer.
 *
 * {@link eye} says where a player sees from and how far. {@link near} are the players with an eye that reaches a node, and
 * {@link seen} those of them who have nothing in the way.
 *
 * On a page something comes into sight a moment after the server has seen it, so let an eye reach a little further than the
 * screen.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Known, Node, Node2D, Player } from "arcadekit"
 * import { Sight2D } from "arcadekit/spatial"
 *
 * class Hero extends Node.Service<Hero>()("Hero", {
 *   make: Effect.gen(function*() {
 *     const { slot } = yield* Player.Me
 *     yield* Sight2D.eye({ range: 25 })
 *     yield* Known.only(Sight2D.near)
 *     const at = yield* Node2D.place({ x: slot * 40, y: 0 })
 *     return { at: at.get }
 *   })
 * }) {}
 *
 * class Zone extends Node.Service<Zone>()("Zone", {
 *   make: Effect.map(Player.each("Heroes", Hero), heroes => ({ heroes: heroes.known }))
 * }) {}
 *
 * export const Game = Node.simulation(Zone, { authority: "server" })
 * ```
 */
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import { needsAll, quickly, quickOf } from "../internal/node/known.js"
import { poseOf } from "../internal/node/place.js"
import { Current, Making, pathOf, rest, type Tree, type View, within } from "../internal/node/tree.js"
import * as Known from "../Known.js"
import type { Deferred, InMatch, InTick, Owned } from "../Node.js"
import { type Pose, space } from "../Node2D.js"
import * as Body2D from "../physics/2d/Body2D.js"
import type { Id } from "../Player.js"
import { type Leaf, pointed } from "./search.js"

export interface EyeOptions<R = never> {
  /** How far it reaches from the place of the node, in world units. */
  readonly range: number
  /** Whose eye it is, such as a whole team. Without it, it is that of the player whose branch this is. */
  readonly for?: Known.Who<R>
}

interface Eye {
  readonly range: number
  readonly who: Known.Who<any>
}
const name = "Sight2D"

/**
 * A player sees from where this node is. In a mode it holds as long as the mode does.
 *
 * @category Sight
 * @since 1.0.0-alpha.3
 */
export const eye = <R = Owned>(options: EyeOptions<R>): Effect.Effect<void, never, Making | Deferred<R>> => Effect.map(Making, node => {
  const { range, for: who = Known.owner } = options
  if (!Number.isFinite(range) || range < 0) throw new RangeError("Expected `range` to be a nonnegative finite distance")
  if (node.parts.has(name)) throw new TypeError(`${pathOf(node)} has an eye already. Give each eye a node of its own`)
  node.parts.set(name, { range, who } satisfies Eye)
}) as never

interface Looking {
  readonly range: number
  readonly at: Pose
  readonly players: Effect.Effect<Known.Players, never, any>
  /** What `players` gave, in a commit. */
  known: Known.Players | undefined
}
/** The eyes that reach a place, each with how far it is from there. */
type Eyes = (place: Pose) => readonly { readonly eye: Looking; readonly distance: number }[]

const looking = new WeakMap<View<unknown>, Eyes>()
/** Every eye of the game. In a commit nothing moves, so each says only once where it is and whose it is. */
function eyesOf(tree: Tree): Eyes {
  needsAll(tree, name)
  const known = tree.at && looking.get(tree.at)
  if (known) return known
  const eyes = tree.nodes().filter(it => it.parts.has(name)).map((from): Looking => {
    const { range, who } = from.parts.get(name) as Eye, { at } = tree
    // It is copied, because a game can fill the same set again for the next eye.
    const ask = Effect.map(within(from, () => who as Known.Who), those => those === "everybody" ? those : [...those ?? []])
    const looking: Looking = {
      range, at: poseOf(from, space), known: at && quickOf(who)?.(from) as Known.Players | undefined,
      players: at ? Effect.suspend(() => looking.known ? Effect.succeed(looking.known) : Effect.map(ask, those => looking.known = those)) : ask
    }
    return looking
  })
  // Every hidden node of the game asks, and most eyes are far from it.
  const boxes = eyes.map(({ range, at: { x, y } }, at): Leaf => ({ at, min: [x - range, y - range, 0], max: [x + range, y + range, 0] }))
  const ranges = eyes.map(({ range }) => range).sort((a, b) => a - b), around = pointed(boxes, ranges[ranges.length >> 1] || 1)
  const near: Eyes = ({ x, y }) => {
    const all: { readonly eye: Looking; readonly distance: number }[] = []
    for (const { at } of around(x, y)) {
      const eye = eyes[at]!, distance = Math.hypot(eye.at.x - x, eye.at.y - y)
      if (distance <= eye.range) all.push({ eye, distance })
    }
    return all
  }
  if (tree.at) looking.set(tree.at, near)
  return near
}

/** The players whose eyes reach this node, as far as `clear` lets them. */
const reached = (
  clear: (from: Pose, to: Pose, distance: number) => Effect.Effect<boolean, never, any>
): Effect.Effect<Known.Players, never, any> =>
  Effect.gen(function*() {
    const node = yield* Current, place = poseOf(node, space), seen = new Set<Id>()
    for (const { eye: { at, players: asked }, distance } of eyesOf(rest(node))(place)) {
      const players = yield* asked
      if (players !== "everybody" && Array.from(players).every(id => seen.has(id))) continue
      if (!(yield* clear(place, at, distance))) continue
      if (players === "everybody") return players
      for (const id of players) seen.add(id)
    }
    return seen
  })

/**
 * The players with an {@link eye} that reaches this node.
 *
 * @category Sight
 * @since 1.0.0-alpha.3
 */
export const near: Known.Who<Current | InMatch | InTick> = quickly(reached(() => Effect.succeed(true)), node => {
  const { tree } = node, seen = new Set<Id>()
  for (const { eye } of eyesOf(tree)(poseOf(node, space))) {
    const players = eye.known ?? tree.now(tree.asking(eye.players as Effect.Effect<Known.Players>))
    if (players === "everybody") return players
    for (const id of players) seen.add(id)
  }
  return seen
})

/**
 * The players with an {@link eye} that reaches this node and has no body in the way. `past` says as which groups the look
 * goes, as `Body2D.raycast` takes them, so what stops it are the bodies that interact with those: `past: Groups.make(Movers,
 * Walls)` is stopped by walls and not by movers. It looks at the middle of the node.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Known, Node } from "arcadekit"
 * import { Body, Body2D, Groups, Shape } from "arcadekit/physics/2d"
 * import { Sight2D } from "arcadekit/spatial"
 *
 * const Walls = 1, Movers = 2
 *
 * export class Tank extends Node.Service<Tank>()("Tank", {
 *   make: Effect.gen(function*() {
 *     yield* Sight2D.eye({ range: 22 })
 *     yield* Known.only(Sight2D.seen({ past: Groups.make(Movers, Walls) }))
 *     const body = yield* Body2D.make(Body.dynamic({ shape: Shape.box(1.6, 1), groups: Groups.make(Movers) }), { x: 0, y: 0 })
 *     return { pose: body.pose.get }
 *   })
 * }) {}
 * ```
 *
 * @category Sight
 * @since 1.0.0-alpha.3
 */
export const seen = ({ past }: { readonly past: number }): Known.Who<Current | InMatch | InTick> =>
  reached((from, to, distance) => distance < 0.01 ? Effect.succeed(true)
    : Effect.map(Body2D.raycast(from, { x: (to.x - from.x) / distance, y: (to.y - from.y) / distance }, distance, { groups: past }), Option.isNone))
