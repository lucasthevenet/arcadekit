import type * as Vec3 from "../../math/Vec3.js"

const longest = (vectors: readonly Vec3.Vec3[]) => {
  let best = vectors[0]!, most = -1
  for (const v of vectors) {
    const size = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z)
    if (size > most) [best, most] = [v, size]
  }
  return [best, most] as const
}
const cross = (a: Vec3.Vec3, b: Vec3.Vec3) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x })

/**
 * What is wrong with the points of a hull, as the solver sees them: in 32 bits. Rapier makes wrong faces for a hull that is
 * thinner than about 1/300 of its length, and says nothing.
 */
export function fault(points: readonly Vec3.Vec3[]): string | undefined {
  const n = points.length
  if (n < 4) return `A hull has at least 4 points, and this one has ${n}`
  if (n > 256) return `A hull has at most 256 points, and this one has ${n}. Take them from a simpler model`
  const from = ({ x, y, z }: Vec3.Vec3, all: readonly Vec3.Vec3[]) => all.map(p => ({ x: p.x - x, y: p.y - y, z: p.z - z }))
  const near = from({ x: Math.fround(points[0]!.x), y: Math.fround(points[0]!.y), z: Math.fround(points[0]!.z) },
    points.map(p => ({ x: Math.fround(p.x), y: Math.fround(p.y), z: Math.fround(p.z) })))
  // From an end of the hull to the point farthest from it, then the one farthest from that line, then the size across their plane.
  const p = from(longest(near)[0], near), [along, length] = longest(p), [up, area] = longest(p.map(v => cross(along, v)))
  const heights = p.map(v => v.x * up.x + v.y * up.y + v.z * up.z)
  return (Math.max(...heights) - Math.min(...heights)) * 100 > length * area ? undefined
    : "A hull is at least 1/100 as thick as it is long, and this one is thinner. For a plate or a beam use Shape.box"
}
