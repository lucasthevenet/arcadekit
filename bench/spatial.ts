// Separate construction from repeated lookups on the same immutable snapshot.
import { strict as assert } from "node:assert"
import { performance } from "node:perf_hooks"
import type { Entity } from "arcadekit/ecs"
import { Bounds2, Vec2 } from "arcadekit/math"
import { Spatial2D } from "arcadekit/spatial"

let seed = 57
function coordinate() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 0x1_0000_0000 * 4096
}
const box = (size: number) => Bounds2.fromCenter(Vec2.make(coordinate(), coordinate()), Vec2.make(size, size))
const entries = Array.from({ length: 10_000 }, (_, index) => ({
  entity: { index, generation: 1 }, bounds: box(8)
}))
const queries = Array.from({ length: 500 }, () => box(64))
const scan = (area: Bounds2.Bounds2) => {
  const hits: Entity.Ref[] = []
  for (const { entity, bounds } of entries) if (Bounds2.intersects(bounds, area)) hits.push(entity)
  return hits
}
const expected = queries.map(scan)

function measure(name: string, build: () => Pick<Spatial2D.Index, "overlap">) {
  const builds: number[] = [], batches: number[] = []
  for (let i = -3; i < 9; i++) {
    const start = performance.now()
    const index = build()
    const ready = performance.now()
    const hits = queries.map(area => index.overlap(area))
    const stop = performance.now()
    assert.deepEqual(hits, expected)
    if (i >= 0) {
      builds.push(ready - start)
      batches.push(stop - ready)
    }
  }
  const median = (times: number[]) => +times.sort((a, b) => a - b)[Math.floor(times.length / 2)]!.toFixed(3)
  return { name, entries: entries.length, queries: queries.length, buildMs: median(builds), batchMs: median(batches) }
}

console.table([
  measure("Scan", () => ({ overlap: scan })),
  measure("Grid", () => Spatial2D.grid(entries, { cellSize: 64 })),
  measure("BVH", () => Spatial2D.bvh(entries))
])
