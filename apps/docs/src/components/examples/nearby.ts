import { Bounds2, Vec2 } from "arcadekit/math"
import { Spatial2D } from "arcadekit/spatial"

export const center = Vec2.make(160, 54)
export const radius = 40
export const points = [
  [24, 25], [29, 82], [59, 53], [88, 27], [101, 75], [125, 25],
  [136, 71], [161, 20], [179, 46], [184, 80], [210, 59], [227, 28],
  [246, 84], [267, 53], [291, 19], [302, 81]
].map(([x, y]) => Vec2.make(x, y))

const index = Spatial2D.grid(points.map((p, index) => ({
  entity: { index, generation: 1 }, bounds: Bounds2.fromCenter(p, Vec2.zero)
})), { cellSize: 20 })

export function nearby(point: Vec2.Vec2, distance: number) {
  return new Set(index.within(point, distance).map(hit => hit.entity.index))
}
