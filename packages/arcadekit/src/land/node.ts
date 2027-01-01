/** Land as a part of a match. */
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { unknown } from "../internal/errors.js"
import { cellOf, type Ref, refOf } from "../internal/node/cell.js"
import { adopt, Current, type Kind, type Live, Making, pathOf, rest, type Tree } from "../internal/node/tree.js"
import type { Area } from "../internal/node/missing.js"
import type { InMatch, InTick } from "../Node.js"
import * as Body3D from "../physics/3d/Body3D.js"
import type * as Physics3D from "../physics/3d/Physics3D.js"
import { surface } from "../physics/internal/definition.js"
import * as Groups from "../physics/internal/Groups.js"
import { groundOf, inTiles, landsOf, type Part, part } from "./ground.js"
import { read, write } from "./text.js"
import { change as changed, type Circle, type Ground, type Height, type Hole, type Land, type Outside, partsOf, type Shown } from "./value.js"

/** How bodies meet a land. */
export interface Options {
  /** As the one of a body, 0.5 by default. Two that touch have the average of theirs. */
  readonly friction?: number
  /** How much of its speed a body keeps when it bounces, from 0 to 1. It is 0 by default. */
  readonly restitution?: number
  /** What it meets, as `Groups.make` gives it. Everything by default. */
  readonly groups?: number
}
/** A land that is part of a match. Offer it to the view that draws it. */
export interface Placed {
  /** What contacts and hits of the land name, for `exclude` and to tell it from a body. */
  readonly node: Ref
  /** What a renderer draws. A game asks for the ground with {@link at}. */
  readonly shown: Effect.Effect<Shown>
}

const check = Schema.decodeUnknownSync(Schema.Struct(surface), { onExcessProperty: "error" })

const kind: Kind = {
  key: "Land",
  make: ({ land, options }: { readonly land: Land; readonly options: Options }) => Effect.map(Making, (node): Placed => {
    partsOf(land)
    const { friction = 0.5, restitution = 0, groups = Groups.all } = check(options)
    Body3D.used(node)
    // Whoever loads the match brings the land, so its name is enough.
    const cell = cellOf<Land>(node, land, { encode: value => write(value as Land, land), decode: json => read(json, land, pathOf(node)), pieces: inTiles(land) })
    node.parts.set(part, { cell, first: land, friction, restitution, groups } satisfies Part)
    return { node: refOf(node), shown: cell.get as Effect.Effect<unknown> as Effect.Effect<Shown> }
  })
}

/**
 * Add a land to the match, for bodies to stand on. It lies where it was made, whatever node it is under, and is gone when
 * that node is.
 *
 * Several lands are one ground. They have the same `cell`, and may touch but not overlap. Where two touch, the heights on
 * their border are equal.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Land } from "arcadekit/land"
 * import { Noise } from "arcadekit/math"
 * import { Body, Body3D, Shape } from "arcadekit/physics/3d"
 *
 * const hills = Land.make({ width: 256, depth: 256, height: (x, z) => 9 * Noise.simplex(7, { size: 80 }, x, z) })
 *
 * class Boulder extends Node.Service<Boulder>()("Boulder", {
 *   make: () => Body3D.make(Body.dynamic({ shape: Shape.sphere(1) }), { x: 0, y: 20, z: 0 })
 * }) {}
 * export class Valley extends Node.Service<Valley>()("Valley", {
 *   make: () => Effect.gen(function*() {
 *     const land = yield* Land.add("Hills", hills, { friction: 0.8 })
 *     const boulder = yield* Boulder.add("Boulder")
 *     return { land, boulder }
 *   })
 * }) {}
 * ```
 *
 * @since 1.0.0-alpha.3
 */
export const add = (name: string, land: Land, options: Options = {}): Effect.Effect<Placed, never, Current | Making | Physics3D.Engine> =>
  adopt<Placed>(kind, name, { land, options })

/** The match of a node, once that is made. */
function running(node: Live, what: string, instead: string): Tree {
  if (node.tree.making > 0 && !node.tree.page) throw new TypeError(`${what} the match, and ${pathOf(node)} is still being made. ${instead}`)
  return rest(node)
}

/**
 * What is at a place of the land of this match: ground with its height, a hole, or nothing because no land is there.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Land } from "arcadekit/land"
 *
 * // For a handler that puts something on the ground.
 * export const heightAt = (x: number, z: number) =>
 *   Effect.map(Land.at(x, z), place => place._tag === "Ground" ? place.height : undefined)
 * ```
 *
 * @since 1.0.0-alpha.3
 */
export const at = (x: number, z: number): Effect.Effect<Ground | Hole | Outside, never, Current | InMatch | InTick> => Effect.map(Current, node => {
  const tree = running(node, "Land.at asks", "Ask the land itself with `Land.placeAt`")
  if (isMissing(tree.unsure, { x, z, radius: 0 })) throw unknown
  return groundOf(tree)?.place(x, z) ?? outside
})
/** Whether the ground in a circle, or some of it, is not here. An area of a mesh has an end above, and ground has none. */
const isMissing = (areas: readonly Area[], { x, z, radius }: Circle) => areas.some(({ min, max }) => min.y === -Infinity &&
  x + radius >= min.x && x - radius <= max.x && z + radius >= min.z && z - radius <= max.z)

/**
 * Whether this machine has the ground at a place as the room said last. It is false only on the page of a game with
 * `authority: "server"`, while the page waits for that part of the land. A page draws the ground that it had there until then.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Land } from "arcadekit/land"
 *
 * export const cursor = (x: number, z: number) => Effect.map(Land.here(x, z), here => here ? "crosshair" : "wait")
 * ```
 *
 * @since 1.0.0-alpha.3
 */
export const here = (x: number, z: number): Effect.Effect<boolean, never, Current | InMatch | InTick> => Effect.map(Current, node =>
  !isMissing(running(node, "Land.here asks", "Ask it after `spawn`").missing, { x, z, radius: 0 }))
const outside: Outside = Object.freeze({ _tag: "Outside" })

/**
 * Change the land of this match while it runs, such as for a crater. It asks for the height of each corner in a circle as
 * `Land.edit` does, in every land that the circle touches. A circle beside all land changes nothing.
 *
 * `Land.at` answers with the new ground at once. Bodies, rays and `slide` meet it from the next tick on, and what sleeps on
 * it wakes up. A rollback brings back the ground of then. Every machine of a match works out the change by itself, so use
 * `arcadekit/math` in `height`.
 *
 * @example
 * ```ts
 * import { Land } from "arcadekit/land"
 *
 * // For a handler that hears where a shell hit the ground.
 * export const crater = (at: Land.Flat) => Land.change({ x: at.x, z: at.z, radius: 6 }, (now, { distance }) =>
 *   now === undefined ? now : now - 2 * (1 - distance / 6))
 * ```
 *
 * @since 1.0.0-alpha.3
 */
export const change = (circle: Circle, height: Height): Effect.Effect<void, never, Current | InMatch | InTick> => Effect.flatMap(Current, node => {
  const tree = running(node, "Land.change changes", "Use `Land.edit` before `Land.add`")
  if (isMissing(tree.unsure, circle)) throw unknown
  // All of them are worked out before the first one is written.
  const lands = landsOf(tree).map(at => {
    const { cell } = at.parts.get(part) as Part
    return { cell, now: changed(at.cells[cell.at] as Land, circle, height) }
  })
  return Effect.forEach(lands, ({ cell, now }) => cell.set(now), { discard: true })
})
