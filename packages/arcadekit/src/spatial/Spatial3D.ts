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

/**
 * Whether a {@link member} of a class is within a distance from this node, by the rules of {@link nearest}. With several
 * players in a match, one that is near is enough. While the class has no member it is false.
 *
 * Give it to `Node.active`, and a node rests until somebody comes near. It costs less there than `nearest` does.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node3D } from "arcadekit"
 * import { Spatial3D } from "arcadekit/spatial"
 *
 * class Hero extends Node.Service<Hero>()("Hero", {
 *   make: Effect.andThen(Node3D.place({ x: 0, y: 0, z: 0 }), Spatial3D.member())
 * }) {}
 *
 * export class Guard extends Node.Service<Guard>()("Guard", {
 *   make: Effect.andThen(Node3D.place({ x: 90, y: 0, z: 0 }), Node.active(Spatial3D.within(Hero, 200)))
 * }) {}
 * ```
 */
export const within = <Self, Shape>(type: Context.Service<Self, Shape>, distance: number): Reading<boolean> => nodes.within(type, distance)
