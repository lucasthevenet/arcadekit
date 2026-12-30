import type { Vec2 } from "arcadekit/math"

type Point = Vec2.Vec2
const single = ({ x, y }: Point): Point => ({ x: Math.fround(x) + 0, y: Math.fround(y) + 0 })
const turn = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
/** Jolt takes at most 256 corners for a hull, and a prism has two for each point. */
const most = 64

/** Cut an outline into triangles, ear by ear. */
function ears(p: readonly Point[], ring: number[]) {
  const out: number[][] = []
  while (ring.length > 2) {
    const n = ring.length
    const ear = ring.findIndex((at, i) => {
      const before = ring[(i + n - 1) % n]!, after = ring[(i + 1) % n]!, a = p[before]!, b = p[at]!, c = p[after]!, t = turn(a, b, c)
      return t === 0 || t > 0 && !ring.some(k => k !== before && k !== at && k !== after &&
        turn(a, b, p[k]!) >= 0 && turn(b, c, p[k]!) >= 0 && turn(c, a, p[k]!) >= 0)
    })
    if (ear < 0) throw new TypeError("The outline of the polygon crosses itself")
    const t = [ring[(ear + n - 1) % n]!, ring[ear]!, ring[(ear + 1) % n]!]
    if (turn(p[t[0]!]!, p[t[1]!]!, p[t[2]!]!) > 0) out.push(t)
    ring.splice(ear, 1)
  }
  return out
}

/** Whether `d` is inside the circle through `a`, `b` and `c`. */
function within(a: Point, b: Point, c: Point, d: Point) {
  const ax = a.x - d.x, ay = a.y - d.y, bx = b.x - d.x, by = b.y - d.y, cx = c.x - d.x, cy = c.y - d.y
  const one = ax * ax + ay * ay, two = bx * bx + by * by, three = cx * cx + cy * cy
  const size = one + two + three
  return one * (bx * cy - by * cx) - two * (ax * cy - ay * cx) + three * (ax * by - ay * bx) > 1e-9 * size * size
}

/** Parts without notches that fill an outline. Thin ones are avoided, because what hits a thin one may leave it on the wrong side. */
export function parts(points: readonly Point[]): readonly (readonly Point[])[] {
  const p = points.map(single), ring = [...p.keys()]
  let area = 0
  for (let i = 1; i + 1 < p.length; i++) area += turn(p[0]!, p[i]!, p[i + 1]!)
  if (area < 0) ring.reverse()
  const convex = ring.every((_, i) => turn(p[ring[i]!]!, p[ring[(i + 1) % ring.length]!]!, p[ring[(i + 2) % ring.length]!]!) >= 0)
  if (convex && p.length <= most) return [ring.map(i => p[i]!)]
  const all = ears(p, ring)
  // Swap the shared side of two triangles while that makes them less thin.
  const side = (a: number, b: number) => a * 1024 + b
  for (let round = 0, swapped = true; swapped && round < 100; round++) {
    swapped = false
    const by = new Map<number, number>()
    all.forEach((t, i) => t.forEach((a, k) => by.set(side(a, t[(k + 1) % 3]!), i)))
    const stale = new Set<number>()
    for (let i = 0; i < all.length; i++) for (let k = 0; k < 3; k++) {
      const t = all[i]!, a = t[k]!, b = t[(k + 1) % 3]!, c = t[(k + 2) % 3]!, j = by.get(side(b, a))
      if (j === undefined || stale.has(i) || stale.has(j)) continue
      const d = all[j]!.find(x => x !== a && x !== b)!
      if (!within(p[a]!, p[b]!, p[c]!, p[d]!) || turn(p[c]!, p[a]!, p[d]!) <= 0 || turn(p[d]!, p[b]!, p[c]!) <= 0) continue
      all[i] = [c, a, d]
      all[j] = [d, b, c]
      stale.add(i).add(j)
      swapped = true
    }
  }
  // Join neighbours while the result has no notch, over the longest shared sides first.
  const length = (a: number, b: number) => (p[a]!.x - p[b]!.x) ** 2 + (p[a]!.y - p[b]!.y) ** 2
  const pieces: (number[] | undefined)[] = [...all], owner = new Map<number, number>()
  pieces.forEach((t, i) => t!.forEach((a, k) => owner.set(side(a, t![(k + 1) % 3]!), i)))
  const shared = [...owner.keys()].map(s => [Math.floor(s / 1024), s % 1024] as const).filter(([a, b]) => a < b && owner.has(side(b, a)))
    .sort((x, y) => length(...y) - length(...x) || side(...x) - side(...y))
  for (const [a, b] of shared) {
    const i = owner.get(side(a, b))!, j = owner.get(side(b, a))!
    if (i === j) continue
    const one = pieces[i]!, two = pieces[j]!
    if (one.length + two.length - 2 > most) continue
    const from = one.indexOf(b), other = two.indexOf(a)
    const joined = [...one.slice(from), ...one.slice(0, from), ...Array.from({ length: two.length - 2 }, (_, k) => two[(other + 1 + k) % two.length]!)]
    if (!joined.every((x, k) => turn(p[x]!, p[joined[(k + 1) % joined.length]!]!, p[joined[(k + 2) % joined.length]!]!) >= 0)) continue
    pieces[i] = joined
    pieces[j] = undefined
    joined.forEach((x, k) => owner.set(side(x, joined[(k + 1) % joined.length]!), i))
  }
  return pieces.flatMap(piece => piece ? [piece.map(i => p[i]!)] : [])
}

/** The area of an outline, and its moment of inertia about the centre of that area at a density of one. */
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
  return { mass: Math.abs(area), inertia: Math.abs(inertia) - Math.abs(area) * (x * x + y * y) }
}
