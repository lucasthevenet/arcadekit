import { add, cross, dot, normalize, scale, sub, type V3 } from "../rig/math.ts"
import type { Camera } from "./shot.ts"

/** Where a camera looks, and what is right and up in its picture. */
export function basis({ eye, roll, target }: Camera) {
  const forward = normalize(sub(target, eye))
  const flat = normalize(cross(forward, [0, 1, 0]))
  const above = cross(flat, forward)
  const [c, s] = [Math.cos(roll), Math.sin(roll)]
  return { forward, right: add(scale(flat, c), scale(above, s)), up: add(scale(above, c), scale(flat, -s)) }
}

/** Where things of the world land in the picture, the same way `overlay.wgsl` does it. */
export function aim(camera: Camera, aspect: number) {
  const { forward, right, up } = basis(camera)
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
  return { point: (p: V3) => along(sub(p, camera.eye)), direction: along }
}
