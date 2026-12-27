import { strict as assert } from "node:assert"
import { test } from "vitest"
import { Option } from "effect"
import * as Three from "three"
import { Bounds2, Bounds3, Vec2, Vec3 } from "arcadekit/math"
import { Spatial2D, Spatial3D } from "arcadekit/spatial"

interface Item<B> { readonly name: string; readonly bounds: B }
const boundsOf = <B>(item: Item<B>) => item.bounds
const names = (items: readonly Item<unknown>[]) => items.map(item => item.name)

function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 0x1_0000_0000
  }
}

test("closed 2D queries include tangencies, give back the items and break ties by their order in the list", () => {
  const left = { name: "left", bounds: Bounds2.point(Vec2.make(-3, -4)) }
  const right = { name: "right", bounds: Bounds2.point(Vec2.make(3, 4)) }
  const wide = { name: "wide", bounds: Bounds2.make(Vec2.make(5, 0), Vec2.make(9, 2)) }
  for (const items of [[left, right, wide], [wide, right, left]]) {
    for (const index of [Spatial2D.grid(items, boundsOf, { cellSize: 2 }), Spatial2D.bvh(items, boundsOf)]) {
      assert.equal(index.size, 3)
      const hits = index.within(Vec2.zero, 5)
      assert.deepEqual(names(hits.map(hit => hit.item)), names(items))
      assert.equal(hits[0]!.item, items[0])
      assert.deepEqual(Option.getOrThrow(index.nearest(Vec2.zero)), hits[0])
      assert.deepEqual(Option.getOrThrow(index.nearest(Vec2.zero, { where: item => item !== items[0] })), hits[1])
      assert.deepEqual(index.within(Vec2.zero, 5, { where: item => item !== items[1] }), [hits[0], hits[2]])
      assert.deepEqual(index.overlap(Bounds2.make(Vec2.make(3, -1), Vec2.make(5, 4))), items.filter(item => item !== left))
      assert.deepEqual(index.overlap(Bounds2.point(Vec2.make(5, 1)), { where: item => item !== wide }), [])
      assert.equal(Option.isNone(index.nearest(Vec2.zero, { maxDistance: 4.999 })), true)
      assert.deepEqual(Option.getOrThrow(index.raycast(Vec2.zero, Vec2.make(3, 0), 5)), {
        item: wide, point: { x: 5, y: 0 }, distance: 5
      })
      assert.equal(Option.isNone(index.raycast(Vec2.zero, Vec2.unitX, 5, { where: item => item !== wide })), true)
      const inside = Vec2.make(7, 1)
      assert.deepEqual(Option.getOrThrow(index.raycast(inside, Vec2.unitY, 0)), { item: wide, point: inside, distance: 0 })
      assert.ok(Object.isFrozen(hits) && Object.isFrozen(hits[0]))
    }
  }
})

test("an index holds any list, also one with equal items", () => {
  const index = Spatial2D.bvh([4, 1, 4], n => Bounds2.point(Vec2.make(n, 0)))
  assert.deepEqual(index.overlap(Bounds2.make(Vec2.zero, Vec2.make(9, 9))), [4, 1, 4])
  assert.deepEqual(index.within(Vec2.make(5, 0), 9).map(hit => hit.item), [4, 4, 1])
})

test("a grid copies its inputs, deduplicates cell visits and handles enormous boxes and unsafe cell coordinates", () => {
  const large = { name: "large", bounds: Bounds2.fromCenter(Vec2.zero, Vec2.make(1e30, 1e30)) }
  const small = { name: "small", bounds: { min: { x: -8, y: -8 }, max: { x: 8, y: 8 } } }
  const items = [large, small]
  const index = Spatial2D.grid(items, boundsOf, { cellSize: 2 })
  small.bounds.min.x = 8
  items.reverse()
  assert.deepEqual(index.overlap(Bounds2.fromCenter(Vec2.zero, Vec2.make(5, 5))), [large, small])
  assert.deepEqual(names(index.within(Vec2.zero, 1e30).map(hit => hit.item)), ["large", "small"])
  assert.deepEqual(index.overlap(Bounds2.point(Vec2.make(1e29, 0))), [large])
  assert.deepEqual(index.within(Vec2.zero, 0).map(hit => hit.distance), [0, 0])
})

test("every 2D query agrees with a scan of the list, with many ties and with a filter", () => {
  const next = random(91)
  // Few places for many boxes, so that most distances occur more than once.
  const whole = (size: number) => Math.floor(next() * size)
  for (let round = 0; round < 40; round++) {
    const items = Array.from({ length: 60 }, (_, i) => ({
      name: String(i), bounds: Bounds2.fromCenter(Vec2.make(whole(9), whole(9)), Vec2.make(whole(3), whole(3)))
    }))
    const odd = (item: Item<unknown>) => Number(item.name) % 2 === 1
    for (const index of [Spatial2D.grid(items, boundsOf, { cellSize: 3 }), Spatial2D.bvh(items, boundsOf)]) {
      for (const where of [undefined, odd]) {
        const listed = where ? items.filter(where) : items, filter = where ? { where } : {}
        const p = Vec2.make(whole(9), whole(9)), radius = whole(5)
        const area = Bounds2.fromCenter(p, Vec2.make(whole(6), whole(6)))
        const sorted = listed.map(item => ({
          item, point: Bounds2.closest(item.bounds, p), distance: Bounds2.distance(item.bounds, p)
        })).sort((a, b) => a.distance - b.distance)
        const reach = sorted.filter(hit => hit.distance <= radius)
        assert.deepEqual(index.overlap(area, filter), listed.filter(item => Bounds2.intersects(item.bounds, area)))
        assert.deepEqual(index.within(p, radius, filter), reach)
        assert.deepEqual(Option.getOrUndefined(index.nearest(p, filter)), sorted[0])
        assert.deepEqual(Option.getOrUndefined(index.nearest(p, { ...filter, maxDistance: radius })), reach[0])
        // Along an axis, a ray meets a box where the box begins.
        const ahead = listed.filter(({ bounds: { min, max } }) => min.y <= p.y && p.y <= max.y && max.x >= p.x)
          .map(item => ({ item, distance: Math.max(0, item.bounds.min.x - p.x) }))
          .sort((a, b) => a.distance - b.distance)[0]
        const hit = Option.getOrUndefined(index.raycast(p, Vec2.unitX, 20, filter))
        assert.equal(hit?.item, ahead?.item)
        assert.equal(hit?.distance, ahead?.distance)
      }
    }
  }
})

test("3D grid and BVH agree with direct box queries and Three.js rays on a seeded distribution", () => {
  const next = random(123)
  const vector = (size: number) => Vec3.make(next() * size, next() * size, next() * size)
  const position = () => Vec3.subtract(vector(100), Vec3.make(50, 50, 50))
  const items = Array.from({ length: 300 }, (_, i) => ({ name: String(i), bounds: Bounds3.fromCenter(position(), vector(12)) }))
  const grid = Spatial3D.grid(items, boundsOf, { cellSize: 8 })
  const bvh = Spatial3D.bvh(items, boundsOf)
  const three = (v: Vec3.Vec3) => new Three.Vector3(v.x, v.y, v.z)
  const boxes = items.map(({ bounds }) => new Three.Box3(three(bounds.min), three(bounds.max)))
  for (let i = 0; i < 120; i++) {
    const p = position(), radius = next() * 20
    const area = Bounds3.fromCenter(p, vector(30))
    const matches = items.filter(item => Bounds3.intersects(item.bounds, area))
    const sorted = items.map(item => ({
      item, distance: Bounds3.distance(item.bounds, p), point: Bounds3.closest(item.bounds, p)
    })).sort((a, b) => a.distance - b.distance)
    const near = sorted.filter(h => h.distance <= radius)
    const v = position()
    const ray = new Three.Ray(three(p), three(v).normalize())
    const hits = boxes.flatMap((box, k) => {
      const point = box.containsPoint(ray.origin) ? ray.origin : ray.intersectBox(box, new Three.Vector3())
      if (!point || point.distanceTo(ray.origin) > 60) return []
      return [{ item: items[k]!, distance: point.distanceTo(ray.origin) }]
    }).sort((a, b) => a.distance - b.distance)
    for (const index of [grid, bvh]) {
      assert.deepEqual(index.overlap(area), matches)
      assert.deepEqual(index.within(p, radius), near)
      assert.deepEqual(Option.getOrThrow(index.nearest(p)), sorted[0])
      assert.deepEqual(Option.getOrUndefined(index.nearest(p, { maxDistance: radius })), near[0])
      const hit = Option.getOrUndefined(index.raycast(p, v, 60))
      assert.equal(hit?.item, hits[0]?.item)
      if (hit) assert.ok(Math.abs(hit.distance - hits[0]!.distance) < 1e-9)
    }
  }
})

test("empty indexes and malformed requests have explicit outcomes", () => {
  const point = () => Bounds3.point(Vec3.zero)
  const empty = Spatial3D.bvh([], point)
  assert.ok(Option.isNone(empty.nearest(Vec3.zero)))
  assert.ok(Option.isNone(empty.raycast(Vec3.zero, Vec3.unitZ, 100)))
  assert.throws(() => empty.raycast(Vec3.zero, Vec3.zero, 100), RangeError)
  assert.throws(() => empty.within(Vec3.zero, -1), RangeError)
  assert.throws(() => empty.nearest(Vec3.one, { maxDistance: NaN }), RangeError)
  assert.throws(() => Spatial3D.grid([], point, { cellSize: 0 }), RangeError)
  assert.throws(() => Spatial3D.bvh([1], () => ({ min: Vec3.one, max: Vec3.zero })), /Inverted/)
  assert.throws(() => Spatial3D.bvh([1], () => Bounds3.point({ x: NaN, y: 0, z: 0 })), RangeError)
})
