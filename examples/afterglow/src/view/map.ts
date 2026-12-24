/** A course seen from above, scaled into a square of 100 by 100. */
import { type CourseId, frameAt, lift, type Track, trackOf } from "../track/index.ts"

function survey(track: Track) {
  const xs = track.frames.map(({ position }) => position.x), zs = track.frames.map(({ position }) => position.z)
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
  const scale = 92 / Math.max(right - left, bottom - top)
  const place = (x: number, z: number) =>
    [50 + (x - (left + right) / 2) * scale, 50 + (z - (top + bottom) / 2) * scale] as const
  const corners = track.frames.filter((_, i) => i % 6 === 0)
    .map(({ position }) => place(position.x, position.z).map(n => n.toFixed(1)).join(" "))
  return {
    outline: `M${corners.join("L")}Z`,
    /** Where a craft is on the map. */
    at(distance: number, offset: number) {
      const { x, z } = lift(frameAt(track, distance), offset)
      return place(x, z)
    }
  }
}

const maps = new Map<CourseId, ReturnType<typeof survey>>()
export const mapOf = (id: CourseId) => maps.get(id) ?? maps.set(id, survey(trackOf(id))).get(id)!
