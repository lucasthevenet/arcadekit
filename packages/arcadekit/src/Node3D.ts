/**
 * Nodes that are somewhere in space. A node is placed relative to the one above it, so a wheel goes where its car goes. A
 * body from `arcadekit/physics/3d` has a place of its own.
 */
import type * as Effect from "effect/Effect"
import type { State } from "./internal/node/cell.js"
import { placed } from "./internal/node/place.js"
import type { Current, Making, Space } from "./internal/node/tree.js"
import * as Quat from "./math/Quat.js"
import * as Vec3 from "./math/Vec3.js"

/** A position and a rotation, as a unit quaternion. */
export interface Pose {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly rotation: Quat.Quat
}
/** A pose that need not name its rotation. */
export interface At {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly rotation?: Quat.Quat
}

/**
 * A pose given relative to another one, as seen from outside.
 *
 * @category Poses
 * @since 1.0.0-alpha.3
 */
export function compose(above: Pose, own: At): Pose {
  const { x, y, z } = Vec3.add(Vec3.make(above.x, above.y, above.z), Quat.rotate(above.rotation, Vec3.make(own.x, own.y, own.z)))
  return { x, y, z, rotation: Quat.multiply(above.rotation, own.rotation ?? Quat.identity) }
}

/**
 * A pose as seen from another one, which {@link compose} takes back.
 *
 * @category Poses
 * @since 1.0.0-alpha.3
 */
export function relative(above: Pose, pose: Pose): Pose {
  const back = Quat.inverse(above.rotation)
  const { x, y, z } = Quat.rotate(back, Vec3.make(pose.x - above.x, pose.y - above.y, pose.z - above.z))
  return { x, y, z, rotation: Quat.multiply(back, pose.rotation) }
}

/**
 * The pose this far from one to another, turning the short way.
 *
 * @category Poses
 * @since 1.0.0-alpha.3
 */
export const lerp = (from: Pose, to: Pose, t: number): Pose => ({
  x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, z: from.z + (to.z - from.z) * t,
  rotation: Quat.slerp(from.rotation, to.rotation, t)
})

/** How poses combine, for a renderer that places nodes. */
export const space: Space<Pose> = { identity: Object.freeze({ x: 0, y: 0, z: 0, rotation: Quat.identity }), compose, relative, lerp }
const own = placed(space)

/**
 * Put this node somewhere, relative to the node above it. The state it returns moves it.
 *
 * @category Places
 * @since 1.0.0-alpha.3
 */
export const place = (at: At): Effect.Effect<State<Pose>, never, Making> =>
  own.place({ x: at.x, y: at.y, z: at.z, rotation: at.rotation ?? Quat.identity })

/**
 * Where this node is in the game, with everything that carries it.
 *
 * @category Places
 * @since 1.0.0-alpha.3
 */
export const pose: Effect.Effect<Pose, never, Current> = own.pose
