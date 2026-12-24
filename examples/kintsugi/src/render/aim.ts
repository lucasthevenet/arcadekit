import { add, cross, dot, normalize, scale, sub, type V3 } from "../rig/math.ts"
import type { Camera } from "./shot.ts"

/** Where things of the world land in the picture, the same way `overlay.wgsl` does it. */
export function aim(camera: Camera, aspect: number) {
  const forward = normalize(sub(camera.target, camera.eye))
  const flat = normalize(cross(forward, [0, 1, 0]))
  const above = cross(flat, forward)
  const [c, s] = [Math.cos(camera.roll), Math.sin(camera.roll)]
  const right = add(scale(flat, c), scale(above, s))
  const up = add(scale(above, c), scale(flat, -s))
  const tan = Math.tan(camera.fov / 2)
  const along = (d: V3) => {
    const depth = dot(d, forward)
    const z = Math.max(depth, 1e-3)
    return {
      uv: [0.5 + 0.5 * dot(d, right) / (z * tan * aspect), 0.5 - 0.5 * dot(d, up) / (z * tan)] as const,
      depth,
      /** Picture heights that one metre covers there. */
      metre: 0.5 / (z * tan)
    }
  }
  return { forward, point: (p: V3) => along(sub(p, camera.eye)), direction: along }
}
