import { strict as assert } from "node:assert"
import { performance } from "node:perf_hooks"
import { Vec2 } from "arcadekit/math"
import { Nav } from "arcadekit/navigation"

// Alternating gaps force a long detour. The grid and endpoints stay fixed.
const width = 96, height = 64
const surface = Nav.grid(Array.from({ length: height }, (_, y) =>
  Array.from({ length: width }, (_, x) => {
    if (x % 16 === 8 && (x % 32 === 8 ? y < height - 3 : y > 2)) return 0
    return (x * 13 + y * 29) % 11 === 0 ? 4 : 1
  })
), { diagonal: true })
const from = Vec2.zero, to = Vec2.make(width - 1, height - 1)
const expected = Nav.findPath(surface, from, to)
assert.equal(expected._tag, "Found")

function percentile(ms: number[], p: number) {
  ms.sort((a, b) => a - b)
  return +ms[Math.ceil(ms.length * p) - 1]!.toFixed(3)
}

function measure(budget?: number) {
  const totals: number[] = [], slices: number[] = []
  for (let i = -10; i < 40; i++) {
    const start = performance.now()
    let result: Nav.Search
    if (budget === undefined) {
      result = Nav.findPath(surface, from, to)
      if (i >= 0) slices.push(performance.now() - start)
    } else {
      result = Nav.start(surface, from, to)
      while (result._tag === "Searching") {
        const before = performance.now()
        result = Nav.advance(result, budget)
        if (i >= 0) slices.push(performance.now() - before)
      }
    }
    if (i >= 0) totals.push(performance.now() - start)
    assert.deepEqual(result, expected)
  }
  return {
    budget: budget ?? "unlimited", expanded: expected.expanded, ticks: slices.length / totals.length,
    medianTotalMs: percentile(totals, 0.5), medianTickMs: percentile(slices, 0.5), p95TickMs: percentile(slices, 0.95)
  }
}
console.table([measure(), measure(256), measure(64)])
