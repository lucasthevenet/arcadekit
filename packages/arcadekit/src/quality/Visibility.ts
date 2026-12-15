import type { Camera as Camera2D } from "../camera/Camera2D.js"
import type { Camera as Camera3D } from "../camera/Camera3D.js"
import * as Bounds2 from "../math/Bounds2.js"
import type { Bounds3 } from "../math/Bounds3.js"
import type { Vec3 } from "../math/Vec3.js"

/** Conservative broad phase for rotated 2D views. */
export const visible = (camera: Camera2D, box: Bounds2.Bounds2) => Bounds2.intersects(camera.visible, box)

/** Extract inward planes for the zero-to-one clip depth used by Camera3D. */
export function frustum(camera: Camera3D) {
  const m = camera.matrix
  function plane(row: number, sign: number, w = 1) {
    const x = w * m[3] + sign * m[row]!, y = w * m[7] + sign * m[4 + row]!
    const z = w * m[11] + sign * m[8 + row]!, d = w * m[15] + sign * m[12 + row]!
    const len = Math.hypot(x, y, z)
    return { x: x / len, y: y / len, z: z / len, d: d / len }
  }
  const planes = [plane(0, 1), plane(0, -1), plane(1, 1), plane(1, -1), plane(2, 1, 0), plane(2, -1)]
  function sphere(p: Vec3, radius = 0) {
    if (!Number.isFinite(radius) || radius < 0) throw new RangeError("Invalid bounding radius")
    for (const n of planes) if (n.x * p.x + n.y * p.y + n.z * p.z + n.d < -radius - 1e-9) return false
    return true
  }
  function box({ min, max }: Bounds3) {
    for (const n of planes) {
      const x = n.x < 0 ? min.x : max.x, y = n.y < 0 ? min.y : max.y, z = n.z < 0 ? min.z : max.z
      if (n.x * x + n.y * y + n.z * z + n.d < -1e-9) return false
    }
    return true
  }
  return { sphere, box }
}
