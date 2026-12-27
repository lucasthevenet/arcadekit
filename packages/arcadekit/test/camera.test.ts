import { strict as assert } from "node:assert"
import { test } from "vitest"
import { Camera2D, Camera3D, Viewport } from "arcadekit/camera"
import { Vec2, Vec3 } from "arcadekit/math"
import { map, park, setup, surface, travel } from "./fixtures/camera/camera.ts"

test("split extents exclude gutters, letterbox bars and the shared far edge", () => {
  const [a, b] = Viewport.split(surface, 2, 1, 8)
  assert.equal(a!.width, 476)
  assert.equal(b!.x, 484)
  assert.equal(Viewport.contains(a!, Vec2.make(476, 20)), false)
  assert.equal(Viewport.contains(b!, Vec2.make(483, 20)), false)
  assert.deepEqual(Viewport.fit(surface, 1, 1), Viewport.make(480, 480, 240, 0))
  assert.deepEqual(Viewport.pointer(surface, Viewport.make(240, 120, 9, 11), Vec2.make(129, 71)), Vec2.make(480, 240))
  assert.throws(() => Viewport.split(surface, 2, 1, 970))
})

test("rotated and shaken cameras and minimap round trip thousands of points", () => {
  const camera = Camera2D.make({ viewport: Viewport.split(surface, 2)[1]!, center: Vec2.make(700, 400), zoom: 1.25, rotation: .9 })
  const shake = { amplitude: 30, duration: 14, seed: 3, elapsed: 2 }
  const moved = Camera2D.shake(camera, shake)
  assert.deepEqual(moved.offset, Camera2D.shake(camera, shake).offset)
  assert.deepEqual(Camera2D.shake(moved, { ...shake, elapsed: 14 }).matrix, camera.matrix)
  for (const c of [camera, moved, map]) for (let i = 0; i < 1000; i++) {
    const p = Vec2.make(i * 7 % 1920, i * 17 % 960)
    assert.ok(Vec2.distance(c.screenToWorld(c.worldToScreen(p)), p) < 1e-8)
  }
})

test("bounds account for rotation and dead zones keep a stationary target still", () => {
  const c = Camera2D.make({ viewport: Viewport.make(400, 200), center: Vec2.zero, rotation: Math.PI / 2, bounds: park })
  assert.ok(Vec2.distance(c.center, Vec2.make(100, 200)) < 1e-7)
  const d = Camera2D.follow(c, Vec2.add(c.center, Vec2.one), { deadZone: Vec2.make(4, 4) })
  assert.ok(Vec2.distance(d.center, c.center) < 1e-7)
  let rover = { ...setup(true, 1)[0]!, goal: park.max }
  for (let i = 0; i < 360; i++) rover = travel(rover)
  assert.deepEqual(rover.at, park.max)
  assert.ok(rover.camera.visible.max.x <= park.max.x + 1e-6)
  assert.throws(() => Camera2D.make({ ...c, zoom: 0 }))
})

test("half a second of following ends in one place, however many steps it takes", () => {
  const after = (hz: number) => {
    let camera = Camera2D.make({ viewport: surface, center: Vec2.zero })
    const options = { deadZone: Vec2.make(20, 20), speed: 6, dt: 1 / hz }
    for (let i = 0; i < hz / 2; i++) camera = Camera2D.follow(camera, Vec2.make(110, 0), options)
    return camera.center.x
  }
  // The dead zone ends 100 away. A speed of 6 per second leaves e ** -3 of that after half a second.
  for (const hz of [2, 30, 60, 144]) assert.ok(Math.abs(after(hz) - 95.0213) < 1e-4, `${hz} Hz ends at ${after(hz)}`)
  const camera = Camera2D.make({ viewport: surface, center: Vec2.zero })
  assert.deepEqual(Camera2D.follow(camera, Vec2.make(110, 0), { speed: 6, dt: 0 }).center, Vec2.zero)
  for (const bad of [{ speed: -1, dt: 1 }, { speed: 6, dt: -1 }, { speed: NaN, dt: 1 }, { speed: 6, dt: Infinity }]) {
    assert.throws(() => Camera2D.follow(camera, Vec2.one, bad), RangeError)
  }
})

test("3D projection, unprojection and picking agree with both lens types", () => {
  const base = { viewport: map.viewport, eye: Vec3.make(3, 5, 7), target: Vec3.zero, near: .1, far: 100 }
  for (const projection of [{ kind: "perspective", fov: Math.PI / 3 }, { kind: "orthographic", height: 8 }] as const) {
    const c = Camera3D.make({ ...base, projection })
    const p = Vec3.make(1, 2, -1)
    const screen = c.worldToScreen(p)
    assert.ok(Vec3.distance(p, c.screenToWorld(screen, screen.z)) < 1e-9)
    const ray = c.ray(screen)
    assert.ok(Vec3.length(Vec3.cross(Vec3.subtract(p, ray.origin), ray.direction)) < 1e-9)
    assert.throws(() => c.screenToWorld(screen, 2))
    assert.throws(() => Camera3D.make({ ...base, projection, target: base.eye }))
  }
})
