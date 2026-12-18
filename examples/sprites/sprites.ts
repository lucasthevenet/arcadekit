import type { Level } from "arcadekit/level"
import { Animation } from "arcadekit/animation"
import { Vec2 } from "arcadekit/math"

export const sheet = Animation.sheet({ width: 16, height: 16, columns: 4, rows: 1 })
export const rails: Level.Grid = {
  layer: "Rails", origin: Vec2.zero, width: 160, height: 10, cellWidth: 16, cellHeight: 16,
  data: Array.from({ length: 1600 }, (_, i) => [4, 8].includes(Math.floor(i / 160)) ? 1 : 0)
}
export const stars = Array.from({ length: 20 }, (_, i) => ({
  x: 148 + i * 110, y: [1, 2, 4].includes(i % 5) ? 48 : 112
}))
export const start = () => ({ distance: 0, y: 112, score: 0 })
export function advance(run: ReturnType<typeof start>) {
  const star = stars.find(s => s.x === run.distance + 48)
  if (star?.y === run.y) run.score++
  run.distance++
  return run.distance >= rails.width * 16 - 320
}
