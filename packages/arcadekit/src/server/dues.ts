/** How far each geometry of a match is from the players of one machine, so that it gets the nearest first. */
import * as Schema from "effect/Schema"
import { eachIn, type Geometry, namedIn } from "../internal/geometry.js"
import type { State } from "../internal/kernel/records.js"
import { stood } from "../internal/node/place.js"
import { held } from "../internal/node/tree.js"
import { changedIn } from "../land/ground.js"
import { magnitude } from "../math/internal.js"
import * as Vec3 from "../math/Vec3.js"
import { space } from "../Node3D.js"
import type { Due } from "./parts.js"

/** A mesh says how far its triangles reach from the node that holds it. */
const hasBox = Schema.is(Schema.Struct({ min: Vec3.schema, max: Vec3.schema }))
/** The farthest that anything in a box can be from the node, however that is turned. */
const reachOf = (value: unknown) => hasBox(value) ? magnitude(
  Math.max(-value.min.x, value.max.x), Math.max(-value.min.y, value.max.y), Math.max(-value.min.z, value.max.z)
) : 0

/**
 * This geometry of the match, with its distance to the nearest of these players. A player is where the first node of their
 * branch is that has a place. Without one all of it is equally far, and so is geometry that no node with a place holds. A
 * tile of a land is as far as the ground in it.
 */
export function duesOf({ game }: State, players: readonly string[], geometry: Iterable<Geometry>): readonly Due[] {
  const rows = new Map(Array.from(geometry, one => [one.name, one])), away = new Map<string, number>()
  // Most matches have none, and to look through all their nodes would cost a joiner time.
  const all = rows.size < 2 ? [] : [...held(game.tree.lease(game).root)]
  const eyes = all.flatMap(top => {
    if (!top.owner || !players.includes(top.owner.id)) return []
    const first = [...held(top)].find(({ place }) => place?.space === space), at = first && stood(first, space)
    return at ? [at] : []
  })
  const reach = (name: string, far: (eye: Vec3.Vec3) => number) =>
    away.set(name, Math.max(0, Math.min(...eyes.map(far), away.get(name) ?? Infinity)))
  if (eyes.length > 0) for (const node of all) {
    const tiles = changedIn(node)
    if (tiles) {
      // Land lies where it was made, whatever node has it.
      for (const { name, min, max } of tiles) reach(name, eye => {
        const beside = (axis: "x" | "y" | "z") => Math.max(min[axis] - eye[axis], 0, eye[axis] - max[axis])
        return magnitude(beside("x"), beside("y"), beside("z"))
      })
      continue
    }
    const { props, cells } = node.last!, at = stood(node, space)
    if (at) for (const one of namedIn([props, cells])) for (const [name] of eachIn(one)) {
      reach(name, eye => magnitude(at.x - eye.x, at.y - eye.y, at.z - eye.z) - reachOf(one))
    }
  }
  return Array.from(rows.values(), ({ name, bytes }) => ({ name, bytes, away: away.get(name) ?? Infinity }))
}
