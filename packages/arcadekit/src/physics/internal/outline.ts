import type * as Vec2 from "../../math/Vec2.js"

type Point = Vec2.Vec2
const turn = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)

/**
 * Whether the sides `ab` and `cd` cross, or one ends on the other. Two that lie on one line do not count. In an outline,
 * a side next to them then touches the other one, or turns back.
 */
const meet = (a: Point, b: Point, c: Point, d: Point) =>
  Math.sign(turn(a, b, c)) !== Math.sign(turn(a, b, d)) && Math.sign(turn(c, d, a)) !== Math.sign(turn(c, d, b))

/** What is wrong with an outline, as the solver sees it: in 32 bits. Only + - * and compares, so every engine agrees. */
export function fault(points: readonly Point[]): string | undefined {
  const n = points.length
  if (n < 3) return `A polygon has at least 3 points, and this one has ${n}`
  if (n > 1024) return `A polygon has at most 1,024 points, and this one has ${n}. Cut it into several bodies`
  const p = points.map(({ x, y }) => ({ x: Math.fround(x), y: Math.fround(y) }))
  for (let i = 0; i < n; i++) {
    const a = p[i]!, next = (i + 1) % n, b = p[next]!
    if (a.x === b.x && a.y === b.y) return `Points ${i} and ${next} of the polygon are the same. Leave one out`
  }
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n, a = p[i]!, b = p[next]!, c = p[(i + 2) % n]!
    if (!turn(a, b, c) && (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < 0) {
      return `The outline of the polygon turns back on itself at point ${next}`
    }
    for (let j = i + 2; j < n - (i ? 0 : 1); j++) {
      if (meet(a, b, p[j]!, p[(j + 1) % n]!)) {
        return `The outline of the polygon crosses or touches itself, from point ${i} to ${next} and from point ${j} to ${(j + 1) % n}`
      }
    }
  }
  return undefined
}
