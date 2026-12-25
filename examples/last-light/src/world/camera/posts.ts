import { Kind, stride, type Mesh } from "../mesh.ts"
import type { Crowd } from "../solid.ts"
import type { Post } from "./watch.ts"

/** The heights between which a lens may be. */
const [knee, head] = [0.4, 1.6]

/** How far the wood or the stone of a mesh reaches out at the height of a lens, and how high it goes. */
function hard({ vertices }: Mesh) {
  const data = new DataView(vertices.buffer, vertices.byteOffset, vertices.byteLength)
  let [radius, top] = [0, 0]
  for (let at = 0; at < vertices.byteLength; at += stride) {
    const kind = data.getUint8(at + 27)
    if (kind !== Kind.bark && kind !== Kind.rock) continue
    const [x, y, z] = [data.getFloat32(at, true), data.getFloat32(at + 4, true), data.getFloat32(at + 8, true)]
    top = Math.max(top, y)
    if (y > knee && y < head) radius = Math.max(radius, Math.hypot(x, z))
  }
  return { radius, top }
}

/** What in a crowd is hard and stands up to the height of a lens. Logs that lie on the ground do not. */
export function postsOf({ detail, copies }: Crowd): readonly Post[] {
  const { radius, top } = hard(detail[0]!.mesh)
  if (radius === 0) return []
  return copies.flatMap(({ at: [x, , z], x: across, y: up }) =>
    top * up[1] > 0.9 && up[1] > 0.7 * Math.hypot(...up) ? [{ x, z, radius: radius * Math.hypot(...across) }] : []
  )
}
