import { test } from "vitest"
import assert from "node:assert/strict"
import { Particles, Particles3D, Trail } from "arcadekit/particles"
import { Quat, Vec2, Vec3 } from "arcadekit/math"
import { bloom } from "./fixtures/particles/particles.ts"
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
test("ten steps of a tenth of a tick are one tick, however it is slowed, turned and fed", () => {
  const go = (steps: number) => {
    const e = Particles.make({ ...config, capacity: 20, lifetime: [9, 9], drag: .5, spin: [1, 1], rate: 2 })
    e.burst(Vec2.zero, 1)
    // The first step brings it to its speed.
    e.step(undefined, 0, 0)
    for (let i = 0; i < steps * 2; i++) e.step(undefined, 0, 1 / steps)
    const [{ rotation, alpha }] = rows(e) as [Particles.Quad]
    for (let i = 0; i < steps * 2; i++) e.step(Vec2.zero, 2, 1 / steps)
    return { rotation, alpha, born: e.count - 1 }
  }
  const one = go(1), tenths = go(10)
  assert.ok(Math.abs(one.rotation - tenths.rotation) < 1e-9 && Math.abs(one.alpha - tenths.alpha) < 1e-9)
  assert.deepEqual([one.born, tenths.born], [4, 4])
  // The speed after a tick is the same too, so the way of the next whole tick is.
  const next = (steps: number) => {
    const e = Particles.make({ ...config, lifetime: [9, 9], drag: .5 })
    e.burst(Vec2.zero, 1)
    for (let i = 0; i < steps; i++) e.step(undefined, 0, 1 / steps)
    const from = rows(e)[0]!.x
    e.step()
    return rows(e)[0]!.x - from
  }
  assert.ok(Math.abs(next(1) - next(10)) < 1e-9)
  for (const by of [-1, NaN, Infinity]) assert.throws(() => Particles.make(config).step(undefined, 0, by), /Invalid particle step/)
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
test("a particle is drawn on its way between two ticks, from where and when it was born", () => {
  const e = Particles.make({ ...config, capacity: 5, lifetime: [4, 4], gravity: Vec2.make(0, 1), spin: [.2, .2] })
  const at = (alpha: number) => { const row = {} as Particles.Quad; e.write(row, 0, alpha); return row }
  const center = ({ x, y, width, height }: Particles.Quad) => [x + width / 2, y + height / 2]
  e.burst(Vec2.make(10, 20), 1)
  // It was born at this tick, so it is not there on the way to it.
  assert.deepEqual([at(.5).width, at(.5).alpha, ...center(at(.5))], [0, 0, 10, 20])
  assert.deepEqual([at(1).width, at(1).alpha], [4, 1])
  e.step()
  assert.deepEqual([...center(at(0)), at(0).width, at(0).alpha, at(0).rotation], [10, 20, 4, 1, 0])
  assert.deepEqual([...center(at(.5)), at(.5).width, at(.5).alpha, at(.5).rotation], [11, 20.5, 3.75, .875, .1])
  const before = at(1)
  assert.deepEqual([...center(before), before.width], [12, 21, 3.5])
  e.step()
  const { x, y, width, alpha } = at(0)
  assert.deepEqual([x, y, width, alpha], [before.x, before.y, before.width, before.alpha])
})
test("an emitter turns with its place, and its rate can change", () => {
  const e = Particles.make({ ...config, capacity: 5 })
  e.burst({ x: 0, y: 0, angle: Math.PI / 2 }, 1)
  e.step()
  const [row] = rows(e)
  assert.ok(Math.abs(row!.x + row!.width / 2) < 1e-12 && Math.abs(row!.y + row!.height / 2 - 2) < 1e-12)
  e.reset()
  for (const rate of [.5, .5, 2]) e.step(Vec2.zero, rate)
  assert.equal(e.count, 3)
  assert.throws(() => e.step(Vec2.zero, -1), RangeError)
  assert.throws(() => e.step(Vec2.zero, NaN), RangeError)
})
test("particles in space leave in a cone around their direction, which turns with their place", () => {
  const spread = .8, e = Particles3D.make({
    capacity: 800, speed: [3, 3], lifetime: [9, 9], size: [1, 1], direction: { x: 0, y: 0, z: -5 }, spread
  })
  /** The angle between each way and an axis. */
  const angles = (axis: Vec3.Vec3) => Array.from({ length: e.count }, (_, i) => {
    const row = {} as Particles3D.Billboard
    e.write(row, i)
    assert.ok(Math.abs(Math.hypot(row.x - 1, row.y, row.z) - 3) < 1e-9)
    return Math.acos(Math.min(1, ((row.x - 1) * axis.x + row.y * axis.y + row.z * axis.z) / 3))
  })
  e.burst({ x: 1, y: 0, z: 0 }, 800)
  e.step()
  const ahead = angles(Vec3.make(0, 0, -1))
  assert.ok(Math.max(...ahead) <= spread / 2 + 1e-9 && Math.max(...ahead) > spread / 2 - .02)
  // Half of a small cone's directions are within about 0.7 of its width, so they do not crowd in the middle.
  const inner = ahead.filter(angle => angle < spread / 2 * Math.SQRT1_2).length / 800
  assert.ok(inner > .43 && inner < .57)
  e.reset()
  e.burst({ x: 1, y: 0, z: 0, rotation: Quat.fromAxisAngle(Vec3.unitX, Math.PI / 2) }, 800)
  e.step()
  assert.ok(Math.max(...angles(Vec3.unitY)) <= spread / 2 + 1e-9)
  assert.throws(() => Particles3D.make({ capacity: 1, speed: [1, 1], lifetime: [1, 1], size: [1, 1], direction: Vec3.zero }), RangeError)
  assert.throws(() => Particles3D.make({ capacity: 1, speed: [1, 1], lifetime: [1, 1], size: [1, 1], spread: 7 }), RangeError)
})
test("particles in space go all around, fall and are drawn between two ticks", () => {
  const e = Particles3D.make({ capacity: 500, speed: [1, 1], lifetime: [9, 9], size: [2, 1], gravity: Vec3.make(0, -4, 0) })
  e.burst(Vec3.zero, 500)
  e.step()
  const all = Array.from({ length: 500 }, (_, i) => { const row = {} as Particles3D.Billboard; e.write(row, i); return row })
  const mean = (of: (row: Particles3D.Billboard) => number) => all.reduce((sum, row) => sum + of(row), 0) / 500
  for (const [axis, middle] of [["x", 0], ["y", -4], ["z", 0]] as const) assert.ok(Math.abs(mean(row => row[axis]) - middle) < .1)
  const half = {} as Particles3D.Billboard
  e.write(half, 7, .5)
  for (const axis of ["x", "y", "z"] as const) assert.ok(Math.abs(half[axis] - all[7]![axis] / 2) < 1e-12)
})

test("a particle keeps its number when others are gone, and nobody gets it again", () => {
  const dots = Particles3D.make({ capacity: 40, lifetime: [1, 9], speed: [1, 2], size: [1, 1] })
  const out = { x: 0, y: 0, z: 0, size: 0, rotation: 0, tint: 0, alpha: 0 }, gone = new Set<number>()
  let known = new Map<number, number>()
  for (let step = 0; step < 60; step++) {
    if (step === 30) dots.reset()
    dots.step({ x: step * 100, y: 0, z: 0 }, 3)
    const now = new Map(Array.from({ length: dots.count }, (_, index) => {
      dots.write(out, index)
      return [dots.id(index), out.x] as const
    }))
    assert.equal(now.size, dots.count)
    for (const [id, x] of now) {
      assert.ok(!gone.has(id))
      // It has gone on from where it was, and is not one that was born elsewhere.
      if (known.has(id)) assert.ok(Math.abs(x - known.get(id)!) <= 2)
    }
    for (const id of known.keys()) if (!now.has(id)) gone.add(id)
    known = now
  }
  assert.ok(gone.size > 50)
  assert.throws(() => dots.id(dots.count), /Inactive particle/)
})
