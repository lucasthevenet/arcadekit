/** How far each geometry of a match is from the players of one machine, so that it gets the nearest first. */
import * as Schema from "effect/Schema"
import { eachIn, type Geometry, namedIn } from "../internal/geometry.js"
import type { State } from "../internal/kernel/records.js"
import type { Area } from "../internal/node/missing.js"
import { piecesIn } from "../internal/node/pieces.js"
import { stood } from "../internal/node/place.js"
import { held, type View } from "../internal/node/tree.js"
import { magnitude } from "../math/internal.js"
import * as Vec3 from "../math/Vec3.js"
import { space } from "../Node3D.js"
import type { Due } from "./parts.js"

/** A mesh says how far its triangles reach from the node that holds it. */
const hasBox = Schema.is(Schema.Struct({ min: Vec3.schema, max: Vec3.schema }))
/** The farthest that anything in a box can be from the node, however that is turned. */
export const reachOf = (value: unknown) => hasBox(value) ? magnitude(
  Math.max(-value.min.x, value.max.x), Math.max(-value.min.y, value.max.y), Math.max(-value.min.z, value.max.z)
) : 0

interface Standing {
  readonly player: string
  readonly at: Vec3.Vec3
}
const standing = new WeakMap<View<unknown>, readonly Standing[]>()
/** Where these players are. A player is where the first node of their branch is that has a place. */
export function eyesOf({ game }: State, players: readonly string[]): readonly Vec3.Vec3[] {
  const all = standing.get(game) ?? [...held(game.tree.lease(game).root)].flatMap((top): readonly Standing[] => {
    if (!top.owner) return []
    const first = [...held(top)].find(({ place }) => place?.space === space), at = first && stood(first, space)
    return at ? [{ player: top.owner.id, at }] : []
  })
  standing.set(game, all)
  return all.flatMap(({ player, at }) => players.includes(player) ? [at] : [])
}

/** How far a place is from the nearest of them. Without any all is equally far. */
export const awayFrom = (eyes: readonly Vec3.Vec3[], at: Vec3.Vec3) =>
  Math.min(...eyes.map(eye => magnitude(at.x - eye.x, at.y - eye.y, at.z - eye.z)))
/** The same for the nearest place in a box. */
export const awayFromBox = (eyes: readonly Vec3.Vec3[], { min, max }: Area) => Math.min(...eyes.map(eye => {
  const beside = (axis: "x" | "y" | "z") => Math.max(min[axis] - eye[axis], 0, eye[axis] - max[axis])
  return magnitude(beside("x"), beside("y"), beside("z"))
}))

/**
 * This geometry of the match, with its distance to the nearest of these players. Without one all of it is equally far, and so
 * is geometry that no node with a place holds. A piece of a value is as far as what is in it.
 */
export function duesOf(state: State, players: readonly string[], geometry: Iterable<Geometry>): readonly Due[] {
  const rows = new Map(Array.from(geometry, one => [one.name, one])), away = new Map<string, number>()
  // Most matches have none, and to look through all their nodes would cost a joiner time.
  const eyes = rows.size < 2 ? [] : eyesOf(state, players), { game } = state
  const reach = (name: string, far: number) => away.set(name, Math.max(0, Math.min(far, away.get(name) ?? Infinity)))
  if (eyes.length > 0) for (const node of held(game.tree.lease(game).root)) {
    const { props, cells } = node.last!, at = stood(node, space)
    for (const { cell, pieces: { first, differing, geometry, box } } of piecesIn(node)) {
      const now = cells[cell]
      for (const piece of differing(now, first)) reach(geometry(now, piece).name, awayFromBox(eyes, box(now, piece)))
    }
    if (at) for (const one of namedIn([props, cells])) for (const [name] of eachIn(one)) reach(name, awayFrom(eyes, at) - reachOf(one))
  }
  return Array.from(rows.values(), ({ name, bytes }) => ({ name, bytes, away: away.get(name) ?? Infinity }))
}
