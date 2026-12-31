/** Land as a part of a match. */
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { cellOf, type Ref, refOf } from "../internal/node/cell.js"
import { adopt, Current, type Kind, Making, pathOf, rest } from "../internal/node/tree.js"
import type { InMatch, InTick } from "../Node.js"
import * as Body3D from "../physics/3d/Body3D.js"
import type * as Physics3D from "../physics/3d/Physics3D.js"
import { surface } from "../physics/internal/definition.js"
import * as Groups from "../physics/internal/Groups.js"
import { groundOf, type Part, part } from "./ground.js"
import { type Ground, type Hole, type Land, type Outside, partsOf } from "./value.js"

/** How bodies meet a land. */
export interface Options {
  /** As the one of a body, 0.5 by default. Two that touch have the average of theirs. */
  readonly friction?: number
  /** How much of its speed a body keeps when it bounces, from 0 to 1. It is 0 by default. */
  readonly restitution?: number
  /** What it meets, as `Groups.make` gives it. Everything by default. */
  readonly groups?: number
}
/** A land that is part of a match. */
export interface Placed {
  /** What contacts and hits of the land name, for `exclude` and to tell it from a body. */
  readonly node: Ref
  readonly now: Effect.Effect<Land>
}

const check = Schema.decodeUnknownSync(Schema.Struct(surface), { onExcessProperty: "error" })

const kind: Kind = {
  key: "Land",
  make: ({ land, options }: { readonly land: Land; readonly options: Options }) => Effect.map(Making, (node): Placed => {
    partsOf(land)
    const { friction = 0.5, restitution = 0, groups = Groups.all } = check(options)
    Body3D.used(node)
    const { at, get } = cellOf<Land>(node, land, {
      // Whoever loads the match brings the land, so its name is enough.
      encode: value => (value as Land).name,
      decode: name => {
        if (name === land.name) return land
        throw new TypeError(`${pathOf(node)} was saved on the land ${String(name)}, and is ${land.name} now. ` +
          "Load the same file, and calculate a land with `arcadekit/math` instead of `Math`")
      }
    })
    node.parts.set(part, { at, friction, restitution, groups } satisfies Part)
    return { node: refOf(node), now: get }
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
  if (node.tree.making > 0 && !node.tree.page) {
    throw new TypeError(`Land.at asks the match, and ${pathOf(node)} is still being made. Ask the land itself with \`Land.placeAt\``)
  }
  return groundOf(rest(node))?.place(x, z) ?? outside
})
const outside: Outside = Object.freeze({ _tag: "Outside" })
