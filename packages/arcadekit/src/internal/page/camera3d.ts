/** How a camera in space moves and sees. */
import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type { Bounds3 } from "../../math/Bounds3.js"
import * as Mat4 from "../../math/Mat4.js"
import * as Quat from "../../math/Quat.js"
import * as Scalar from "../../math/Scalar.js"
import * as Vec2 from "../../math/Vec2.js"
import * as Vec3 from "../../math/Vec3.js"
import type { Reading } from "../../Node.js"
import * as Node3D from "../../Node3D.js"
import { chase, easing, type Optics } from "./cameras.js"

/** The props of a camera in space. */
export interface Look3D {
  /** Defaults to `"perspective"`. */
  readonly projection?: "perspective" | "orthographic"
  /** How much a perspective one sees from top to bottom, in degrees. Defaults to 50. */
  readonly fov?: number
  /** How much of the world an orthographic one shows from top to bottom. Defaults to 2. */
  readonly height?: number
  /** Nothing nearer than this is drawn. Defaults to 0.1. */
  readonly near?: number
  /** Nothing further away than this is drawn. Defaults to 2000. */
  readonly far?: number
  /** A point of the world to look at. Otherwise it looks along -z of its node. */
  readonly lookAt?: readonly [number, number, number]
  /**
   * How long the camera takes to catch up, also with how its node turns. After this time about a third of the way is left,
   * and after three times as long a twentieth. Without it the camera is there at once.
   */
  readonly smoothing?: Duration.Input
  /** Moves the camera to the right and up, as it sees it, in units of the world. */
  readonly offset?: Vec2.Vec2
}
/** A half line in space, as a raycast takes it. */
export interface Ray {
  readonly origin: Vec3.Vec3
  /** It is 1 long. */
  readonly direction: Vec3.Vec3
}
/** All that a camera sees between `near` and `far`. */
export interface Frustum {
  /** Whether some of a ball may be in it. */
  readonly sphere: (center: Vec3.Vec3, radius?: number) => boolean
  /** Whether some of a box may be in it. */
  readonly box: (box: Bounds3) => boolean
}
/** What a camera in space shows in one frame. */
export interface View3D {
  readonly pose: Node3D.Pose
  /** How far a shake moves the whole picture on the surface, in units of that. */
  readonly shift: Vec2.Vec2
  readonly worldToScreen: (point: Vec3.Vec3) => Vec2.Vec2 | undefined
  readonly screenToWorld: (point: Vec2.Vec2, distance: number) => Vec3.Vec3
  readonly ray: (point: Vec2.Vec2) => Ray
  readonly frustum: () => Frustum
}
/** What a camera in space answers. */
export interface Answers3D {
  /** Where a point of the world is on the surface. Nothing, for one behind the camera. */
  readonly worldToScreen: (point: Vec3.Vec3) => Reading<Vec2.Vec2 | undefined>
  /** What is at a point of the surface, this far in front of the camera. */
  readonly screenToWorld: (point: Vec2.Vec2, distance: number) => Reading<Vec3.Vec3>
  /** All that is under a point of the surface. It starts at `near`. */
  readonly ray: (point: Vec2.Vec2) => Reading<Ray>
  /** What is in sight, for leaving out the rest. */
  readonly frustum: Reading<Frustum>
}
interface State { readonly goal: Node3D.Pose; readonly at: Node3D.Pose }

const ahead = Vec3.make(0, 0, -1)

/** Turned to a point, with up being up. One that looks straight up or down keeps its right side at the right. */
function towards(from: Vec3.Vec3, to: Vec3.Vec3) {
  const z = Vec3.normalize(Vec3.subtract(from, to)), side = Vec3.cross(Vec3.unitY, z)
  if (z === Vec3.zero) return Quat.identity
  const x = Vec3.normalize(Vec3.length(side) < 1e-6 ? Vec3.unitX : side), y = Vec3.cross(z, x), w = 1 + x.x + y.y + z.z
  if (w > 1e-6) return Quat.make(y.z - z.y, z.x - x.z, x.y - y.x, w)
  // It is turned by half a circle, so another part of the quaternion is what is not near 0.
  if (x.x > y.y && x.x > z.z) return Quat.make(1 + x.x - y.y - z.z, y.x + x.y, z.x + x.z, y.z - z.y)
  if (y.y > z.z) return Quat.make(y.x + x.y, 1 + y.y - x.x - z.z, z.y + y.z, z.x - x.z)
  return Quat.make(z.x + x.z, z.y + y.z, 1 + z.z - x.x - y.y, x.y - y.x)
}

/** What a matrix with a depth from 0 to 1 shows, as six planes that look inward. */
function frustumOf(m: Mat4.Mat4): Frustum {
  function plane(row: number, sign: number, w = 1) {
    const x = w * m[3] + sign * m[row]!, y = w * m[7] + sign * m[4 + row]!
    const z = w * m[11] + sign * m[8 + row]!, d = w * m[15] + sign * m[12 + row]!
    const length = Math.hypot(x, y, z)
    return { x: x / length, y: y / length, z: z / length, d: d / length }
  }
  const planes = [plane(0, 1), plane(0, -1), plane(1, 1), plane(1, -1), plane(2, 1, 0), plane(2, -1)]
  return {
    sphere(center, radius = 0) {
      if (!(radius >= 0 && Number.isFinite(radius))) throw new RangeError("Invalid bounding radius")
      return planes.every(({ x, y, z, d }) => x * center.x + y * center.y + z * center.z + d >= -radius - 1e-9)
    },
    // The corner that is furthest inside of a plane says whether the box is past it.
    box: ({ min, max }) => planes.every(({ x, y, z, d }) =>
      x * (x < 0 ? min.x : max.x) + y * (y < 0 ? min.y : max.y) + z * (z < 0 ? min.z : max.z) + d >= -1e-9)
  }
}

export const optics3D: Optics<Node3D.Pose, Look3D, State, View3D, Answers3D> = {
  moves: ["smoothing"],
  begin: goal => ({ goal, at: goal }),
  step({ goal: was, at }, goal, { smoothing }, _, dt) {
    const by = easing(smoothing, dt)
    if (!by) return { goal, at: goal }
    return { goal, at: {
      x: chase(at.x, was.x, goal.x, by), y: chase(at.y, was.y, goal.y, by), z: chase(at.z, was.z, goal.z, by),
      rotation: Quat.slerp(at.rotation, goal.rotation, 1 - by.left)
    } }
  },
  view(was, now, alpha, here, look, { width, height }, shift) {
    const { projection = "perspective", fov = 50, near = 0.1, far = 2000, lookAt } = look, flat = projection === "orthographic"
    const at = easing(look.smoothing, 1) ? Node3D.lerp(was.at, now.at, alpha) : here, from = Vec3.make(at.x, at.y, at.z)
    const rotation = lookAt ? towards(from, Vec3.make(...lookAt)) : at.rotation, { x = 0, y = 0 } = look.offset ?? {}
    const position = Vec3.add(from, Quat.rotate(rotation, Vec3.make(x, y, 0))), back = Quat.inverse(rotation)
    const angle = Scalar.radians(fov), aspect = (width || 1) / (height || 1)
    const lens = flat ? Mat4.orthographic(look.height ?? 2, aspect, near, far) : Mat4.perspective(angle, aspect, near, far)
    // Half of what it sees from top to bottom, for a perspective one at a distance of 1. Half of the surface shows it.
    const half = flat ? (look.height ?? 2) / 2 : Math.tan(angle / 2), units = (height || 1) / 2 / half
    /** The way from the camera to what it shows at a point of the surface at some distance, before it is turned. */
    const way = (point: Vec2.Vec2, distance: number) => {
      const wide = flat ? 1 : distance
      return Vec3.make((point.x - shift.x - width / 2) / units * wide, (height / 2 + shift.y - point.y) / units * wide, -distance)
    }
    const screenToWorld = (point: Vec2.Vec2, distance: number) => Vec3.add(position, Quat.rotate(rotation, way(point, distance)))
    return {
      pose: { ...position, rotation }, shift, screenToWorld,
      worldToScreen(point) {
        const { x, y, z } = Quat.rotate(back, Vec3.subtract(point, position)), distance = -z
        // One without perspective can also show what is behind it, when `near` says so.
        if (flat ? distance < Math.min(near, 0) : distance <= 0) return undefined
        const scale = flat ? units : units / distance
        return Vec2.make(width / 2 + shift.x + x * scale, height / 2 + shift.y - y * scale)
      },
      ray: point => ({
        origin: screenToWorld(point, near), direction: Quat.rotate(rotation, flat ? ahead : Vec3.normalize(way(point, 1)))
      }),
      frustum() {
        const moved = Mat4.translation(Vec3.make(2 * shift.x / (width || 1), -2 * shift.y / (height || 1), 0))
        const view = Mat4.lookAt(position, Vec3.add(position, Quat.rotate(rotation, ahead)), Quat.rotate(rotation, Vec3.unitY))
        return frustumOf(Mat4.multiply(moved, Mat4.multiply(lens, view)))
      }
    }
  },
  answers: view => ({
    worldToScreen: point => Effect.map(view, view => view.worldToScreen(point)),
    screenToWorld: (point, distance) => Effect.map(view, view => view.screenToWorld(point, distance)),
    ray: point => Effect.map(view, view => view.ray(point)),
    frustum: Effect.map(view, view => view.frustum())
  })
}
