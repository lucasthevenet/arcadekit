import { strict as assert } from "node:assert"
import { test } from "node:test"
import { Option } from "effect"
import * as Three from "three"
import { Bounds2, Bounds3, Vec2, Vec3 } from "arcadekit/math"
import { Spatial2D, Spatial3D } from "arcadekit/spatial"

const ref = (index: number, generation = 1) => ({ index, generation })

test("closed 2D queries include tangencies and break ties by slot independent of insertion order", () => {
  const entries = [
    { entity: ref(7), bounds: Bounds2.point(Vec2.make(3, 4)) },
    { entity: ref(3, 2), bounds: Bounds2.point(Vec2.make(-3, -4)) },
    { entity: ref(9), bounds: Bounds2.make(Vec2.make(5, 0), Vec2.make(9, 2)) }
  ]
  for (const index of [Spatial2D.grid(entries, { cellSize: 2 }), Spatial2D.bvh(entries.toReversed())]) {
    assert.equal(index.size, 3)
    const hits = index.within(Vec2.zero, 5)
    assert.deepEqual(hits.map(h => h.entity), [ref(3, 2), ref(7), ref(9)])
    assert.deepEqual(Option.getOrThrow(index.nearest(Vec2.zero)), hits[0])
    assert.deepEqual(Option.getOrThrow(index.nearest(Vec2.zero, { exclude: ref(3, 2) })), hits[1])
    assert.deepEqual(Option.getOrThrow(index.nearest(Vec2.zero, { exclude: ref(3) })), hits[0])
    assert.deepEqual(index.overlap(Bounds2.make(Vec2.make(3, -1), Vec2.make(5, 4))), [ref(7), ref(9)])
    assert.deepEqual(index.overlap(Bounds2.point(Vec2.make(5, 1)), { exclude: ref(9) }), [])
    assert.equal(Option.isNone(index.nearest(Vec2.zero, { maxDistance: 4.999 })), true)
    assert.deepEqual(Option.getOrThrow(index.raycast(Vec2.zero, Vec2.make(3, 0), 5)), {
      entity: ref(9), point: { x: 5, y: 0 }, distance: 5
    })
    assert.equal(Option.isNone(index.raycast(Vec2.zero, Vec2.unitX, 5, { exclude: ref(9) })), true)
    const inside = Vec2.make(7, 1)
    assert.deepEqual(Option.getOrThrow(index.raycast(inside, Vec2.unitY, 0)), { entity: ref(9), point: inside, distance: 0 })
    assert.ok(Object.isFrozen(hits) && Object.isFrozen(hits[0]) && Object.isFrozen(hits[0]!.entity))
  }
})

test("a grid copies its inputs, deduplicates cell visits and handles enormous boxes and unsafe cell coordinates", () => {
  const item = { entity: ref(1), bounds: { min: { x: -8, y: -8 }, max: { x: 8, y: 8 } } }
  const large = Bounds2.fromCenter(Vec2.zero, Vec2.make(1e30, 1e30))
  const index = Spatial2D.grid([item, { entity: ref(0), bounds: large }], { cellSize: 2 })
  item.bounds.min.x = 8
  item.entity.index = 99
  assert.deepEqual(index.overlap(Bounds2.fromCenter(Vec2.zero, Vec2.make(5, 5))), [ref(0), ref(1)])
  assert.deepEqual(index.within(Vec2.zero, 1e30).map(h => h.entity), [ref(0), ref(1)])
  assert.deepEqual(index.overlap(Bounds2.point(Vec2.make(1e29, 0))), [ref(0)])
  assert.deepEqual(index.within(Vec2.zero, 0).map(h => h.distance), [0, 0])
})

test("3D grid and BVH agree with direct box queries and Three.js rays on a seeded distribution", () => {
  let state = 123
  function next() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
  const vector = (size: number) => Vec3.make(next() * size, next() * size, next() * size)
  const position = () => Vec3.subtract(vector(100), Vec3.make(50, 50, 50))
  const entries = Array.from({ length: 300 }, (_, i) => ({
    entity: ref(i), bounds: Bounds3.fromCenter(position(), vector(12))
  }))
  const grid = Spatial3D.grid(entries.toReversed(), { cellSize: 8 })
  const bvh = Spatial3D.bvh(entries)
  const three = (v: Vec3.Vec3) => new Three.Vector3(v.x, v.y, v.z)
  const boxes = entries.map(({ bounds }) => new Three.Box3(three(bounds.min), three(bounds.max)))
  for (let i = 0; i < 120; i++) {
    const p = position(), radius = next() * 20
    const area = Bounds3.fromCenter(p, vector(30))
    const matches = entries.filter(e => Bounds3.intersects(e.bounds, area)).map(e => e.entity)
    const sorted = entries.map(e => ({
      entity: e.entity, distance: Bounds3.distance(e.bounds, p), point: Bounds3.closest(e.bounds, p)
    })).sort((a, b) => a.distance - b.distance || a.entity.index - b.entity.index)
    const near = sorted.filter(h => h.distance <= radius)
    const v = position()
    const ray = new Three.Ray(three(p), three(v).normalize())
    const hits = boxes.flatMap((box, k) => {
      const point = box.containsPoint(ray.origin) ? ray.origin : ray.intersectBox(box, new Three.Vector3())
      if (!point || point.distanceTo(ray.origin) > 60) return []
      return [{ id: k, distance: point.distanceTo(ray.origin) }]
    }).sort((a, b) => a.distance - b.distance || a.id - b.id)
    for (const index of [grid, bvh]) {
      assert.deepEqual(index.overlap(area), matches)
      assert.deepEqual(index.within(p, radius), near)
      assert.deepEqual(Option.getOrThrow(index.nearest(p)), sorted[0])
      assert.deepEqual(Option.getOrUndefined(index.nearest(p, { maxDistance: radius })), near[0])
      const hit = Option.getOrUndefined(index.raycast(p, v, 60))
      assert.equal(hit?.entity.index, hits[0]?.id)
      if (hit) assert.ok(Math.abs(hit.distance - hits[0]!.distance) < 1e-9)
    }
  }
})

test("empty indexes and malformed requests have explicit outcomes", () => {
  const empty = Spatial3D.bvh([])
  assert.ok(Option.isNone(empty.nearest(Vec3.zero)))
  assert.ok(Option.isNone(empty.raycast(Vec3.zero, Vec3.unitZ, 100)))
  assert.throws(() => empty.raycast(Vec3.zero, Vec3.zero, 100), RangeError)
  assert.throws(() => empty.within(Vec3.zero, -1), RangeError)
  assert.throws(() => empty.nearest(Vec3.one, { maxDistance: NaN }), RangeError)
  assert.throws(() => Spatial3D.grid([], { cellSize: 0 }), RangeError)
  const bounds = Bounds3.point(Vec3.zero)
  assert.throws(() => Spatial3D.bvh([{ entity: ref(0), bounds }, { entity: ref(0, 2), bounds }]), /Duplicate/)
  assert.throws(() => Spatial3D.bvh([{ entity: ref(0, 0), bounds }]), /Invalid entity/)
  assert.throws(() => Spatial3D.bvh([{ entity: ref(1), bounds: { min: Vec3.one, max: Vec3.zero } }]), /Inverted/)
})
