import { Vec2 } from "arcadekit/math"
import { Nav } from "arcadekit/navigation"

// The same terrain and endpoints as the Courier scene in the guide.
export const initial = Nav.grid([
  [1, 1, 1, 1],
  [1, 9, 1, 1],
  [1, 0, 0, 1]
])
const start = Vec2.make(0, 1)
const goal = Vec2.make(3, 1)

export function solve(map: Nav.Grid) {
  const result = Nav.findPath(map, start, goal)
  const path = result._tag === "Found" ? result.path : []
  const cells = map.rows.flatMap((row, y) => row.map((cost, x) => {
    const here = (p: Vec2.Vec2) => p.x === x && p.y === y
    const endpoint = here(start) ? "Start" : here(goal) ? "Goal" : undefined
    const next = cost === 9 ? 1 : cost === 1 ? 0 : 9
    const onPath = path.some(here)
    const terrain = cost ? "cost " + cost : "blocked"
    const action = next ? "Set cost to " + next : "Block tile"
    return {
      x, y, cost, next, endpoint, onPath,
      label: `Tile (${x}, ${y}), ${terrain}${onPath ? ", on route" : ""}. ${action}.`
    }
  }))
  return {
    map, cells,
    points: path.map(({ x, y }) => `${x + 0.5},${y + 0.5}`).join(" "),
    summary: result._tag === "Found" ? `${path.length - 1} steps · cost ${result.cost}` : "Unreachable"
  }
}
