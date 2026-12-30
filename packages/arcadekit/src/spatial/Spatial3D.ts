import type * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import type * as Option from "effect/Option"
import * as Nearby from "../internal/node/near.js"
import type { Making } from "../internal/node/tree.js"
import type { Reading } from "../Node.js"
import { type Pose, space } from "../Node3D.js"
import type { Bounds3 } from "../math/Bounds3.js"
import * as Vec3 from "../math/Vec3.js"
import * as Indexes from "./indexes.js"

export type Hit<A> = Indexes.Hit<A, Vec3.Vec3>
export type Index<A> = Indexes.Index<A, Vec3.Vec3, Bounds3>
export type { Filter } from "./indexes.js"

const api = Indexes.indexes<Vec3.Vec3, Bounds3>(3, v => [v.x, v.y, v.z], Vec3.make)

/** Index the items of a list by their boxes in a uniform grid. Cell size is in world units. */
export const grid: <A>(
  items: readonly A[], bounds: (item: A) => Bounds3, options: { readonly cellSize: number }
) => Index<A> = api.grid
/** Index the items of a list by their boxes in a bounding volume hierarchy. */
export const bvh: <A>(items: readonly A[], bounds: (item: A) => Bounds3) => Index<A> = api.bvh

const nodes = Nearby.nearby<Pose>(3, space, ({ x, y, z }) => [x, y, z])

/** A member that is near, as it was after the last tick. */
export type Near<Shape> = Nearby.Near<Shape, Pose>

/**
 * Let {@link nearest} find this node, as a ball around its place. A node without a `radius` is a point. In a mode it
 * holds as long as the mode does.
 */
export const member: (options?: { readonly radius?: number }) => Effect.Effect<void, never, Making> = nodes.member

/**
 * The nearest member of a class, from where this node is now. Never the node itself, nor one that carries it.
 *
 * It finds the members where they were after the last tick, so it does not matter who moves first in this one. A node
 * that joins in this tick is found in the next one, and a node that ends is not found any more. Of two at one distance it
 * is the one that joined first. A class whose nodes are no members is never found.
 *
 * @example
 * ```ts
 * import { Effect, Option } from "effect"
 * import { Node, Node3D } from "arcadekit"
 * import { Spatial3D } from "arcadekit/spatial"
 *
 * class Enemy extends Node.Service<Enemy>()("Enemy", {
 *   make: Effect.gen(function*() {
 *     yield* Node3D.place({ x: 9, y: 0, z: 4 })
 *     yield* Spatial3D.member({ radius: 8 })
 *     const health = yield* Node.state(3)
 *     return { hit: health.update(points => points - 1) }
 *   })
 * }) {}
 *
 * export class Turret extends Node.Service<Turret>()("Turret", {
 *   make: Node.every("500 millis", Effect.gen(function*() {
 *     const target = yield* Spatial3D.nearest(Enemy, { within: 150 })
 *     if (Option.isSome(target)) yield* target.value.part.hit
 *   }))
 * }) {}
 * ```
 */
export const nearest = <Self, Shape>(
  type: Context.Service<Self, Shape>, options?: { readonly within?: number }
): Reading<Option.Option<Near<Shape>>> => nodes.nearest(type, options?.within) as Reading<Option.Option<Near<Shape>>>

/** How often a node has its turn while somebody is this near. See {@link awakeNear}. */
export type Tier = Nearby.Tier

/**
 * Say how often this node and all below it have a turn, by how near a member of a class is. With `400` it goes on in each
 * tick up to that distance. With tiers, such as `[{ within: 200 }, { within: 400, every: 4 }]`, it has a turn in each
 * fourth tick between 200 and 400.
 *
 * Time that goes by between two turns is made up: `Node.delta` is that of all the ticks since the last one, and so is what
 * timers, tweens and animations take in. Bodies move in each tick. Further away than all of it the time of the node stands
 * still, as with a `Node.timeScale` of 0, and is not made up. It still hears signals, presses and messages at once.
 *
 * It asks where the members were after the last tick, which is the same on every machine. No camera has a say in it, so
 * choose a distance that is larger than what any player can see. Say it once for a whole room or area where that is
 * enough, because then nothing in it is asked. A node says it once.
 *
 * It gives whether somebody is near enough for it to go on.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node3D } from "arcadekit"
 * import { Spatial3D } from "arcadekit/spatial"
 *
 * class Hero extends Node.Service<Hero>()("Hero", {
 *   make: Effect.gen(function*() {
 *     yield* Node3D.place({ x: 0, y: 0, z: 0 })
 *     yield* Spatial3D.member()
 *   })
 * }) {}
 *
 * export class Slime extends Node.Service<Slime>()("Slime", {
 *   make: Effect.gen(function*() {
 *     const place = yield* Node3D.place({ x: 900, y: 0, z: 0 })
 *     yield* Spatial3D.awakeNear(Hero, [{ within: 200 }, { within: 400, every: 4 }])
 *     yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(at => ({ ...at, x: at.x - 20 * dt }))))
 *   })
 * }) {}
 * ```
 */
export const awakeNear = <Self, Shape>(
  type: Context.Service<Self, Shape>, near: number | readonly Tier[]
): Effect.Effect<Reading<boolean>, never, Making> => nodes.awakeNear(type, near)
