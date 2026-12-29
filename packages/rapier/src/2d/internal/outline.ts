import type { Vec2 } from "arcadekit/math"

type Point = Vec2.Vec2
const single = ({ x, y }: Point): Point => ({ x: Math.fround(x), y: Math.fround(y) })
const turn = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
const square = (a: Point, b: Point) => (b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y)

/** Rapier drops a corner that turns less than 1.5 degrees from a convex polygon. This is 2 degrees: (sin 2)^2. */
const slight = 0.0012
/** It also drops short sides. This is 1 mm, squared. */
const short = 1e-6
const known = new WeakMap<readonly Point[], boolean>()
/** Whether Rapier can hold an outline as one convex polygon, without losing a corner. */
export function convex(points: readonly Point[]) {
  let answer = known.get(points)
  if (answer === undefined) known.set(points, answer = judge(points.map(single)))
  return answer
}
function judge(p: readonly Point[]) {
  let way = 0
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!, b = p[(i + 1) % p.length]!, c = p[(i + 2) % p.length]!, t = turn(a, b, c)
    const ab = square(a, b), bc = square(b, c)
    if (ab < short || t * t < slight * ab * bc || way && Math.sign(t) !== way) return false
    way = Math.sign(t)
  }
  return true
}

/** Cut an outline that does not cross itself into triangles, ear by ear. Only + - * and compares, so every engine agrees. */
export function triangles(points: readonly Point[]): readonly (readonly [Point, Point, Point])[] {
  const p = points.map(single), ring = [...p.keys()], out: [Point, Point, Point][] = []
  let area = 0
  for (let i = 1; i + 1 < p.length; i++) area += turn(p[0]!, p[i]!, p[i + 1]!)
  if (area < 0) ring.reverse()
  while (ring.length > 2) {
    const n = ring.length
    const ear = ring.findIndex((at, i) => {
      const before = ring[(i + n - 1) % n]!, after = ring[(i + 1) % n]!, a = p[before]!, b = p[at]!, c = p[after]!, t = turn(a, b, c)
      return t === 0 || t > 0 && !ring.some(k => k !== before && k !== at && k !== after &&
        turn(a, b, p[k]!) >= 0 && turn(b, c, p[k]!) >= 0 && turn(c, a, p[k]!) >= 0)
    })
    if (ear < 0) throw new TypeError("The outline of the polygon crosses itself")
    const a = p[ring[(ear + n - 1) % n]!]!, b = p[ring[ear]!]!, c = p[ring[(ear + 1) % n]!]!
    if (turn(a, b, c) > 0) out.push([a, b, c])
    ring.splice(ear, 1)
  }
  return out
}

/** The area of an outline, the centre of that area, and its moment of inertia about it at a density of one. */
export function massOf(points: readonly Point[]) {
  const p = points.map(single), from = p[0]!
  let area = 0, x = 0, y = 0, inertia = 0
  for (let i = 1; i + 1 < p.length; i++) {
    const bx = p[i]!.x - from.x, by = p[i]!.y - from.y, cx = p[i + 1]!.x - from.x, cy = p[i + 1]!.y - from.y, part = (bx * cy - by * cx) / 2
    area += part
    x += part * (bx + cx) / 3
    y += part * (by + cy) / 3
    inertia += part * (bx * bx + by * by + bx * cx + by * cy + cx * cx + cy * cy) / 6
  }
  x /= area
  y /= area
  return { area: Math.abs(area), centre: { x: from.x + x, y: from.y + y }, inertia: Math.abs(inertia) - Math.abs(area) * (x * x + y * y) }
}
