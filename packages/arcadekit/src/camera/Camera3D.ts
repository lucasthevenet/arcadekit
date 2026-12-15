import * as Option from "effect/Option"
import * as Mat4 from "../math/Mat4.js"
import * as Vec2 from "../math/Vec2.js"
import * as Vec3 from "../math/Vec3.js"
import * as Viewport from "./Viewport.js"

export interface Options {
  readonly viewport: Viewport.Viewport
  readonly eye: Vec3.Vec3
  readonly target: Vec3.Vec3
  readonly up?: Vec3.Vec3
  readonly near: number
  readonly far: number
  readonly projection: { readonly kind: "perspective"; readonly fov: number } |
    { readonly kind: "orthographic"; readonly height: number }
}

/** Right-handed view. The lens looks along local -Z, screen Y points down, depth is in [0, 1]. */
export function make(options: Options) {
  const { eye, target, up = Vec3.unitY, near, far, projection, viewport: v } = options
  if (!(near > 0 && near < far && Number.isFinite(far))) throw new RangeError("Invalid camera depth range")
  const viewport = Viewport.make(v.width, v.height, v.x, v.y)
  const z = Vec3.normalize(Vec3.subtract(eye, target))
  const x = Vec3.normalize(Vec3.cross(up, z))
  if (x === Vec3.zero) throw new RangeError("Degenerate camera orientation")
  const y = Vec3.cross(z, x)
  const view = Mat4.make(
    x.x, y.x, z.x, 0, x.y, y.y, z.y, 0, x.z, y.z, z.z, 0,
    -Vec3.dot(eye, x), -Vec3.dot(eye, y), -Vec3.dot(eye, z), 1)
  const aspect = v.width / v.height
  let lens: Mat4.Mat4
  if (projection.kind === "perspective") {
    if (!(projection.fov > 0 && projection.fov < Math.PI)) throw new RangeError("Invalid vertical field of view")
    const k = 1 / Math.tan(projection.fov / 2)
    lens = Mat4.make(k / aspect, 0, 0, 0, 0, k, 0, 0, 0, 0, -far / (far - near), -1, 0, 0, -near * far / (far - near), 0)
  } else {
    if (!(projection.height > 0 && Number.isFinite(projection.height))) throw new RangeError("Invalid camera height")
    const k = 2 / projection.height
    lens = Mat4.make(k / aspect, 0, 0, 0, 0, k, 0, 0, 0, 0, -1 / (far - near), 0, 0, 0, -near / (far - near), 1)
  }
  const matrix = Mat4.multiply(lens, view)
  const inverse = Option.getOrThrow(Mat4.inverse(matrix))
  function worldToScreen(point: Vec3.Vec3) {
    const p = Mat4.transformPoint(matrix, point)
    return Vec3.make(viewport.x + (1 + p.x) * viewport.width / 2, viewport.y + (1 - p.y) * viewport.height / 2, p.z)
  }
  function screenToWorld(point: Vec2.Vec2, depth: number) {
    if (!(depth >= 0 && depth <= 1)) throw new RangeError("Invalid projection depth")
    return Mat4.transformPoint(inverse, Vec3.make(
      (point.x - viewport.x) * 2 / viewport.width - 1, 1 - (point.y - viewport.y) * 2 / viewport.height, depth))
  }
  function ray(point: Vec2.Vec2) {
    const origin = screenToWorld(point, 0)
    return Object.freeze({ origin, direction: Vec3.normalize(Vec3.subtract(screenToWorld(point, 1), origin)) })
  }
  return Object.freeze({ view, lens, matrix, inverse, viewport, worldToScreen, screenToWorld, ray })
}
export type Camera = ReturnType<typeof make>
