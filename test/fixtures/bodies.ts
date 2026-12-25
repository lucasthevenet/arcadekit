/** A body of any shape, for tests where the solver matters and the kind of thing does not. */
import { Entity } from "arcadekit"
import { Quat, Vec3 } from "arcadekit/math"
import { Body as Flat } from "arcadekit/physics/2d"
import { Body as Solid } from "arcadekit/physics/3d"

export const Block2 = Entity.make("Block2", { has: Flat.parts() })
export const Block3 = Entity.make("Block3", { has: Solid.parts() })

interface At2 {
  readonly x: number
  readonly y: number
  readonly vx?: number
}
export const at2 = (body: Flat.Definition, { x, y, vx = 0 }: At2) => ({ body, pose: { x, y }, velocity: { x: vx } })

interface At3 extends Vec3.Vec3 {
  readonly rotation?: Quat.Quat
  readonly vz?: number
  readonly angular?: Vec3.Vec3
}
export const at3 = (body: Solid.Definition, { rotation, vz = 0, angular, ...place }: At3) =>
  ({ body, pose: Solid.pose(Vec3.make(place.x, place.y, place.z), rotation), velocity: Solid.motion(Vec3.make(0, 0, vz), angular) })
