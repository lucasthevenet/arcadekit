import { test } from "vitest"
import assert from "node:assert/strict"
import { Particles, Trail } from "arcadekit/particles"
import { Vec2 } from "arcadekit/math"
import { bloom } from "../examples/particles/particles.ts"
const config = { capacity: 2, speed: [2, 2], lifetime: [2, 2], spread: 0, size: [4, 2] } as const
function rows(e: Particles.Emitter) {
  return Array.from({ length: e.count }, (_, i) => {
    const row = {} as Particles.Quad
    e.write(row, i)
    return row
  })
}

test("capacity, motion, fractional emission, exact expiry and slot reuse", () => {
  const e = Particles.make({ ...config, rate: .5 })
  assert.equal(e.burst(Vec2.zero, 3), 2)
  assert.equal(e.dropped, 1)
  e.step(Vec2.zero)
  const row = rows(e)[0]!
  assert.deepEqual([row.x, row.width, row.alpha], [.5, 3, .5])
  e.step(Vec2.unitY)
  assert.equal(e.count, 1)
  assert.equal(rows(e)[0]!.y, -1)
  e.step()
  e.step()
  assert.throws(() => e.write(row, 0), /Inactive/)
})
test("compaction never updates a moved row twice and reset reproduces the same run", () => {
  const e = bloom(600).sparks
  function run() {
    e.burst(Vec2.zero, 500)
    for (let i = 0; i < 65; i++) e.step()
    for (const p of rows(e)) assert.ok(Math.abs((p.width - 1) / 5 - p.alpha) < 1e-10)
    return rows(e)
  }
  const first = run()
  assert.ok(first.length > 0 && first.length < 500)
  e.reset()
  assert.deepEqual(run(), first)
  for (let i = 0; i < 25; i++) e.step()
  assert.equal(e.count, 0)
})
test("sprite and quad batch writers agree on centers, tint and size", () => {
  const e = Particles.make(config)
  e.burst(Vec2.unitX, 1)
  const sprite = {} as Parameters<ReturnType<typeof e.sprite>>[0]
  e.sprite(2, 8)(sprite, 0)
  assert.deepEqual([sprite.x, sprite.y, sprite.scaleX, sprite.scaleY, sprite.tint], [1, 0, 2, .5, rows(e)[0]!.tint])
  assert.throws(() => Particles.make({ ...config, lifetime: [0, 5] }), RangeError)
  assert.throws(() => e.burst(Vec2.zero, -1), RangeError)
})
test("trail skips tiny steps, wraps, then fades oldest points first", () => {
  const t = Trail.make({ capacity: 2, lifetime: 4, minDistance: 2 })
  for (const x of [0, 1, 2, 4]) t.step(Vec2.make(x, 0))
  const points: number[][] = []
  t.forEach((x, _y, a) => points.push([x, a]))
  assert.deepEqual(points, [[2, .75], [4, 1]])
  t.step(); t.step(); t.step()
  assert.equal(t.count, 1)
  t.step()
  assert.equal(t.count, 0)
})
