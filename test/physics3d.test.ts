import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import { Input, Player, Scene, Session } from "arcadekit"
import { Entity, Phase, Query, System, World } from "arcadekit/ecs"
import { Collisions } from "arcadekit/inspector"
import { Quat, Scalar, Vec3 } from "arcadekit/math"
import { Body, Groups, Physics3D, Shape } from "arcadekit/physics/3d"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { SessionHost } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { count, DominoRun, DominoRunLogic, Tabletop, tiles } from "./fixtures/dominoes/dominoes.ts"

const zero = { gravity: Vec3.zero }
const inspect = Query.make({ read: Body.parts })
const close = (a: number, b: number, tolerance = 0.0001) => assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`)

function arena(physics: Physics3D.Definition, ...items: ReturnType<typeof Body.at>[]) {
  const Studio = Scene.simulation({ name: "Studio", world: World.define(physics) })
  return {
    Studio,
    StudioLogic: Studio.logic({
      init({ world }) {
        for (const item of items) world.spawn(Body.prefab, item)
        return {}
      }
    })
  }
}

it.effect("a 3D sensor lets a sphere through, the floor supports it and contacts stay private", () =>
  Effect.gen(function*() {
    const physics = Physics3D.define({ substeps: 2 })
    const Studio = Scene.simulation({
      name: "Studio", world: World.define(physics), accepts: [Physics3D.Contact],
      model: Schema.Struct({ hits: Schema.Int })
    })
    const StudioLogic = Studio.logic({
      init({ world }) {
        const floor = Body.fixed({ shape: Shape.box(5, 1, 5) })
        const gate = Body.fixed({ shape: Shape.cylinder(0.2, 1), sensor: true })
        const ball = Body.dynamic({ shape: Shape.sphere(0.25), ccd: true })
        world.spawn(Body.prefab, Body.at(floor, Vec3.make(0, -0.5, 0)))
        world.spawn(Body.prefab, Body.at(gate, Vec3.make(0, 2.5, 0)))
        world.spawn(Body.prefab, Body.at(ball, Vec3.make(0, 5, 0.3)))
        return { hits: 0 }
      },
      on: { Contact: ($, e) => ({ hits: $.model.hits + Number(e.phase === "begin") }) }
    })
    const story = yield* Story.simulate(StudioLogic)
    const trace: string[] = []
    for (let i = 1; i <= 90; i++) {
      story.tick()
      const frame = story.world(Studio)!.resource(physics.frame)
      assert.deepEqual(story.emitted, [])
      for (const e of frame.contacts) {
        if (e.phase !== "stay") trace.push([e.a.index, e.b.index, e.phase].join("/"))
        if (e.sensor) assert.deepEqual(frame.manifolds(e.a, e.b), [])
      }
      if (i === 42) {
        assert.equal(frame.contacts[0]!.phase, "stay")
        const clone = yield* Story.simulate(StudioLogic)
        clone.restore(story.checkpoint())
        clone.tick()
        const ahead = yield* Story.simulate(StudioLogic)
        ahead.restore(story.checkpoint())
        ahead.tick()
        assert.equal(clone.checkpoint(), ahead.checkpoint())
      }
    }
    assert.deepEqual(trace, ["1/2/begin", "1/2/end", "0/2/begin"])
    assert.equal(story.model(Studio)!.hits, 2)
    close(story.world(Studio)!.rows(inspect)[2]!.pose.y, 0.25, 0.01)
    const frame = story.world(Studio)!.resource(physics.frame)
    const { a, b } = frame.contacts[0]!
    const m = frame.manifolds(a, b)[0]!
    close(m.normal.y, 1)
    close(frame.manifolds(b, a)[0]!.normal.y, -1)
    close(m.points[0]!.y, 0, 0.01)
    close(m.points[0]!.z, 0.3)
    assert.ok(m.impulse > 0 && Object.isFrozen(m.points[0]))
    assert.deepEqual(frame.manifolds(a, { ...b, generation: 2 }), [])
    const restored = yield* Story.simulate(StudioLogic)
    restored.restore(story.checkpoint())
    assert.deepEqual(restored.world(Studio)!.resource(physics.frame).manifolds(a, b), [m])
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("3D rays, shape casts, rotated overlaps and points use the requested snapshot and filter", () =>
  Effect.gen(function*() {
    const physics = Physics3D.define(zero)
    const solid = Body.fixed({ shape: Shape.box(2, 2, 2), groups: Groups.make(1) })
    const sensor = Body.fixed({ shape: Shape.sphere(0.5), sensor: true, groups: Groups.make(2) })
    const { Studio, StudioLogic } = arena(physics,
      Body.at(solid, Vec3.make(0, 0, 4)), Body.at(sensor, Vec3.make(0, 0, 1)),
      Body.at(Body.kinematic({ shape: Shape.capsule(1, 0.2) }), { x: 0, y: 5, z: 0, vz: 60 })
    )
    const story = yield* Story.simulate(StudioLogic)
    assert.deepEqual(story.world(Studio)!.resource(physics.frame).point(Vec3.unitZ), [])
    story.tick()
    const world = story.world(Studio)!
    const frame = world.resource(physics.frame)
    const forward = Vec3.make(0, 0, 20)
    const front = Option.getOrThrow(frame.raycast(Vec3.zero, forward, 10))
    assert.equal(front.entity.index, 1)
    assert.equal(front.sensor, true)
    close(front.normal.z, -1)
    close(front.point.z, 0.5)
    const wall = Option.getOrThrow(frame.raycast(Vec3.zero, forward, 10, { sensors: "exclude" }))
    assert.equal(wall.entity.index, 0)
    close(wall.distance, 3)
    assert.ok(Object.isFrozen(wall.point))
    assert.deepEqual(Option.getOrThrow(frame.raycast(Vec3.zero, forward, 10, { exclude: front.entity })), wall)
    assert.deepEqual(Option.getOrThrow(frame.raycast(Vec3.zero, forward, 10, { groups: Groups.make(1, 1) })), wall)
    assert.ok(Option.isNone(frame.raycast(Vec3.zero, forward, 0.2)))
    const hit = Option.getOrThrow(frame.castShape(Shape.sphere(0.5), Vec3.zero, forward, 6, { sensors: "exclude" }))
    close(hit.distance, 2.5, 0.001)
    close(hit.point.z, 3, 0.001)
    close(hit.normal.z, -1, 0.001)
    const rod = Shape.box(8, 0.1, 0.1)
    const rotation = Quat.fromAxisAngle(Vec3.unitY, Math.PI / 2)
    assert.deepEqual(frame.overlap(rod, Vec3.zero), [])
    assert.deepEqual(frame.overlap(rod, { ...Vec3.zero, rotation }), [wall.entity, front.entity])
    assert.deepEqual(frame.overlap(rod, Body.pose(Vec3.zero, rotation), { sensors: "only" }), [front.entity])
    const spot = Vec3.make(0, 5, 1)
    const saved = story.checkpoint()
    const expected = [Entity.ref(world.rows(inspect)[2]!.entity)]
    story.tick()
    assert.deepEqual(story.world(Studio)!.resource(physics.frame).point(spot), [])
    assert.deepEqual(frame.point(spot), expected)
    const copy = yield* Story.simulate(StudioLogic)
    copy.restore(saved)
    assert.deepEqual(copy.world(Studio)!.resource(physics.frame).point(spot), expected)
    copy.tick()
    assert.equal(copy.checkpoint(), story.checkpoint())
    assert.throws(() => frame.raycast(Vec3.zero, Vec3.zero, 1), /direction/)
    assert.throws(() => frame.castShape(rod, Vec3.zero, forward, -1), /distance/)
    assert.throws(() => frame.point(Vec3.zero, { groups: -1 }), /groups/)
    assert.throws(() => frame.point({ x: 1, y: 2, z: NaN }), /coordinate/)
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("compound parts keep their local offsets, rotations and a single ECS identity after restore", () =>
  Effect.gen(function*() {
    const physics = Physics3D.define(zero)
    const shape = Shape.compound([
      { shape: Shape.box(3, 0.25, 0.25), position: Vec3.make(2, 0, 0), rotation: Quat.fromAxisAngle(Vec3.unitZ, Math.PI / 2) },
      { shape: Shape.cone(2, 1), position: Vec3.make(-2, 0, 0) }
    ])
    const { Studio, StudioLogic } = arena(physics, Body.at(Body.fixed({ shape }), {
      ...Vec3.zero, rotation: Quat.fromAxisAngle(Vec3.unitY, Math.PI / 2)
    }))
    const story = yield* Story.simulate(StudioLogic)
    story.tick()
    const expected = [Entity.ref(story.world(Studio)!.rows(inspect)[0]!.entity)]
    const restored = yield* Story.simulate(StudioLogic)
    restored.restore(story.checkpoint())
    for (const s of [story, restored]) {
      const frame = s.world(Studio)!.resource(physics.frame)
      assert.deepEqual(frame.point(Vec3.make(0, 1, -2)), expected)
      assert.deepEqual(frame.point(Vec3.make(0, 0, 2)), expected)
      assert.deepEqual(frame.point(Vec3.zero), [])
      assert.deepEqual(frame.overlap(Shape.box(6, 6, 6), Vec3.zero), expected)
      assert.deepEqual(frame.overlap(shape, { ...Vec3.zero, rotation: Quat.fromAxisAngle(Vec3.unitY, Math.PI / 2) }), expected)
    }
    story.tick()
    restored.tick()
    assert.equal(story.checkpoint(), restored.checkpoint())
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("a restored world saves the same bytes as one that went on when bodies lie on many parts", () =>
  Effect.gen(function*() {
    const floor = Shape.compound(Array.from({ length: 16 }, (_, i) => ({
      shape: Shape.box(1, 1, 1), position: Vec3.make(i % 4 - 1.5, 0, Math.floor(i / 4) - 1.5)
    })))
    const { StudioLogic } = arena(Physics3D.define(),
      Body.at(Body.fixed({ shape: floor }), Vec3.zero),
      ...[0, 1, 2, 3].map(i => Body.at(Body.dynamic({ shape: Shape.box(1.5, 1.5, 1.5) }), {
        x: (i % 3) * 1.3 - 1, y: 1.35 + i * 0.3, z: i < 3 ? -1 : 0.1
      }))
    )
    const live = yield* Story.simulate(StudioLogic)
    live.tick(40)
    const joined = yield* Story.simulate(StudioLogic)
    joined.restore(live.checkpoint())
    for (let i = 0; i < 6; i++) {
      live.tick()
      joined.tick()
      assert.equal(joined.checkpoint(), live.checkpoint(), `tick ${live.state.tick}`)
    }
  }).pipe(Effect.provide(Rapier3D.layer)))

/** Hills without any symmetry, with more cells one way than the other and neither count a power of two. */
const hills: Shape.HeightfieldOptions = {
  width: 12, depth: 7, columns: 12, rows: 7, height: (x, z) => Scalar.sin(x / 2) + 0.03 * z * (x + z)
}
const land = Shape.heightfield(hills)
/** The height between the corners. Each cell is cut from the corner with the smallest x and the largest z. */
function surface({ width, depth, columns, rows, height }: Shape.HeightfieldOptions, x: number, z: number) {
  const right = width / columns, ahead = depth / rows
  const column = Math.min(Math.floor((x + width / 2) / right), columns - 1)
  const row = Math.min(Math.floor((z + depth / 2) / ahead), rows - 1)
  const corner = (i: number, j: number) => height((column + i) * right - width / 2, (row + j) * ahead - depth / 2)
  const a = (x + width / 2) / right - column, b = (z + depth / 2) / ahead - row
  const [p, q] = [corner(1, 0), corner(0, 1)]
  return a + b < 1 ? corner(0, 0) * (1 - a - b) + p * a + q * b : corner(1, 1) * (a + b - 1) + p * (1 - b) + q * (1 - a)
}
const down = Vec3.make(0, -1, 0)

it.effect("balls and boxes come to rest on a height field, also exactly on its grid lines and corners", () =>
  Effect.gen(function*() {
    // Both are planes, so the height of rest is known everywhere. A locked body touches them with its lowest point.
    const items = [
      { columns: 20, rows: 14, y: 0, slope: Vec3.zero }, { columns: 5, rows: 42, y: 100, slope: Vec3.make(0.2, 0, -0.1) }
    ].flatMap(({ columns, rows, y, slope }) => {
      const height = (x: number, z: number) => 1 + slope.x * x + slope.z * z
      const field = Shape.heightfield({ width: 20, depth: 14, columns, rows, height })
      const spots = Array.from({ length: 8 * 5 }, (_, i) => ({ x: i % 8 * 2 - 8, z: Math.floor(i / 8) * 2 - 4 }))
        .flatMap(({ x, z }) => [{ x, z }, { x: x + 0.5, z }, { x, z: z + 0.5 }, { x: x + 0.3, z: z + 0.6 }])
      return [
        { body: Body.fixed({ shape: field, friction: 2 }), x: 0, y, z: 0 },
        ...spots.map(({ x, z }, i) => {
          const shape = i % 3 ? Shape.sphere(0.1) : Shape.box(0.2, 0.2, 0.2)
          const rest = i % 3 ? 0.1 * Math.hypot(slope.x, 1, slope.z) : 0.1 * (1 + slope.x - slope.z)
          return {
            body: Body.dynamic({ shape, friction: 2, lockRotation: true }), x, y: y + height(x, z) + rest + 0.3, z,
            rest: y + height(x, z) + rest
          }
        })
      ]
    })
    const { Studio, StudioLogic } = arena(Physics3D.define(), ...items.map(({ body, x, y, z }) => Body.at(body, { x, y, z })))
    const story = yield* Story.simulate(StudioLogic)
    story.tick(45)
    for (const [i, { pose }] of story.world(Studio)!.rows(inspect).entries()) {
      const item = items[i]!
      if (!("rest" in item)) continue
      close(pose.y, item.rest, 0.01)
      close(pose.x, item.x, 0.02)
      close(pose.z, item.z, 0.02)
    }
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("balls and rays find the corners of a wide field, and of one far from the origin", () =>
  Effect.gen(function*() {
    const spots = [-6, -3, -1, 0, 2, 5].flatMap(i => [-4, 0, 1, 7].map(j => [i, j] as const))
    for (const [width, cells, x] of [[2000, 200, 0], [5000, 200, 0], [100_000, 50, 0], [40, 20, 3000], [40, 20, -20_000]] as const) {
      const physics = Physics3D.define(), cell = width / cells
      const field = Shape.heightfield({ width, depth: width, columns: cells, rows: cells, height: () => 0 })
      const { Studio, StudioLogic } = arena(physics,
        Body.at(Body.fixed({ shape: field }), { x, y: 0, z: 0 }),
        ...spots.map(([i, j]) => Body.at(Body.dynamic({ shape: Shape.sphere(0.25) }), { x: x + i * cell, y: 0.4, z: j * cell }))
      )
      const story = yield* Story.simulate(StudioLogic)
      story.tick(60)
      const world = story.world(Studio)!, frame = world.resource(physics.frame)
      for (const { pose } of world.rows(inspect).slice(1)) close(pose.y, 0.25, 0.01)
      for (let i = -9; i < 10; i++) {
        for (let j = -9; j < 10; j++) {
          const hit = frame.raycast({ x: x + i * cell, y: 5, z: j * cell }, down, 4.9 + 1)
          assert.ok(Option.isSome(hit), `${width} m at ${x}, corner ${i}, ${j}`)
        }
      }
    }
  }).pipe(Effect.provide(Rapier3D.layer)))

/** Turns that look random and are the same on every run. */
const turn = (i: number) => Quat.make(Scalar.sin(i * 7), Scalar.sin(i * 11 + 1), Scalar.sin(i * 13 + 2), Scalar.sin(i * 17 + 3))

it.effect("cylinders and cones that hit a height field fast stay on it, also in a compound", () =>
  Effect.gen(function*() {
    const cylinder = Shape.cylinder(0.2, 0.1), cone = Shape.cone(0.2, 0.1)
    const pair = Shape.compound([{ shape: cylinder }, { shape: cylinder, position: Vec3.make(0.2, 0, 0) }])
    const shapes = [Shape.cylinder(0.12, 0.035), cylinder, pair, cone], each = 24
    const bumps = { width: 30, depth: 30, columns: 30, rows: 30, height: (x: number, z: number) => Scalar.sin(x / 4) + 0.5 * Scalar.cos(z / 5) }
    const groups = Groups.make(2, 1), ground = Body.at(Body.fixed({ shape: Shape.heightfield(bumps), groups: Groups.make(1, 2) }), Vec3.zero)
    const Studio = Scene.simulation({ name: "Studio", world: World.define(Physics3D.define()) })
    const StudioLogic = Studio.logic({
      init({ world }) {
        for (const [s, shape] of shapes.entries()) {
          for (let i = 0; i < each; i++) {
            const x = i % 8 * 1.7 - 6 + s / 5, z = Math.floor(i / 8) * 1.9 - 5 + s / 3
            world.spawn(Body.prefab, Body.at(Body.dynamic({ shape, groups }), {
              x, y: surface(bumps, x, z) + 2 + i / 100, z, vy: -12, rotation: turn(s * each + i)
            }))
          }
        }
        return {}
      },
      // The ground comes later than the bodies.
      step: $ => $.write(world => {
        if ($.tick === 3) world.spawn(Body.prefab, ground)
      })
    })
    const story = yield* Story.simulate(StudioLogic)
    story.tick(9)
    const joined = yield* Story.simulate(StudioLogic)
    joined.restore(story.checkpoint())
    for (const { tick } of [story, joined]) tick(45)
    assert.equal(joined.checkpoint(), story.checkpoint())
    const lost = shapes.map(() => 0)
    story.world(Studio)!.rows(inspect).slice(0, -1).forEach(({ pose: { x, y, z } }, i) => {
      if (y < surface(bumps, x, z) - 0.2) lost[Math.floor(i / each)]!++
    })
    // One can still slip through now and then. Without help it is up to every second one.
    for (const n of lost) assert.ok(n <= 1, `lost ${lost}`)
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("a cylinder that flies past the edge of a box keeps its course", () =>
  Effect.gen(function*() {
    const physics = Physics3D.define(zero)
    const v = { x: 15 * Scalar.cos(0.6), y: -15 * Scalar.sin(0.6) }, room = 0.3
    const { Studio, StudioLogic } = arena(physics,
      Body.at(Body.fixed({ shape: Shape.box(4, 4, 4) }), { x: -2, y: -2, z: 0 }),
      ...Array.from({ length: 6 }, (_, i) => Body.at(Body.dynamic({ shape: Shape.cylinder(0.3, 0.25) }), {
        x: (room * -v.y - v.x * (1 + i / 100)) / 15, y: (room * v.x - v.y * (1 + i / 100)) / 15, z: i * 0.6 - 1.5,
        vx: v.x, vy: v.y, rotation: Quat.fromAxisAngle(Vec3.unitX, Math.PI / 2)
      }))
    )
    const story = yield* Story.simulate(StudioLogic)
    for (let i = 0; i < 30; i++) {
      story.tick()
      assert.deepEqual(story.world(Studio)!.resource(physics.frame).contacts, [])
    }
    for (const { velocity } of story.world(Studio)!.rows(inspect).slice(1)) {
      close(velocity.x, v.x)
      close(velocity.y, v.y)
    }
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("a box slides over the cells of flat ground without a hop", () =>
  Effect.gen(function*() {
    const flat = Shape.heightfield({ width: 20, depth: 6, columns: 20, rows: 6, height: () => 0 })
    const { Studio, StudioLogic } = arena(Physics3D.define(),
      Body.at(Body.fixed({ shape: flat, friction: 0 }), Vec3.zero),
      Body.at(Body.dynamic({ shape: Shape.box(0.8, 0.8, 0.8), friction: 0 }), { x: -8, y: 0.4, z: 0.3, vx: 8 })
    )
    const story = yield* Story.simulate(StudioLogic)
    for (let i = 0; i < 90; i++) {
      story.tick()
      const { pose, velocity } = story.world(Studio)!.rows(inspect)[1]!
      close(pose.y, 0.4, 0.01)
      close(velocity.x, 8, 0.01)
    }
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("a height field has its heights at their x and z, and a ray straight down on a grid line hits", () =>
  Effect.gen(function*() {
    const physics = Physics3D.define(zero)
    const rotation = Quat.fromAxisAngle(Vec3.unitY, 0.7)
    const offset = Vec3.make(30, 2, -5)
    const { Studio, StudioLogic } = arena(physics,
      Body.at(Body.fixed({ shape: land }), Vec3.zero), Body.at(Body.fixed({ shape: land }), { ...offset, rotation })
    )
    const story = yield* Story.simulate(StudioLogic)
    story.tick()
    const frame = story.world(Studio)!.resource(physics.frame)
    for (let x = -6; x <= 6; x += 0.25) {
      for (let z = -3.5; z <= 3.5; z += 0.25) {
        // Stay a little inside the outer edge.
        const at = { x: x * 0.999, y: 0, z: z * 0.999 }
        const spot = Math.abs(x) === 6 || Math.abs(z) === 3.5 ? at : { x, y: 0, z }
        const height = surface(hills, spot.x, spot.z)
        const straight = Option.getOrThrow(frame.raycast({ ...spot, y: 9 }, down, 20))
        assert.equal(straight.entity.index, 0)
        close(straight.point.y, height, 0.001)
        const turned = Option.getOrThrow(frame.raycast(Vec3.add(offset, Quat.rotate(rotation, { ...spot, y: 9 })), down, 20))
        assert.equal(turned.entity.index, 1)
        close(turned.point.y, 2 + height, 0.001)
      }
    }
    assert.ok(Option.isNone(frame.raycast({ x: 6.1, y: 9, z: 0 }, down, 20)))
    assert.ok(Option.isNone(frame.raycast({ x: 0, y: 9, z: 3.6 }, down, 20)))
    const ball = Option.getOrThrow(frame.castShape(Shape.sphere(0.01), { x: 2, y: 9, z: 1 }, down, 20))
    close(ball.point.y, surface(hills, 2, 1), 0.001)
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("an overlap finds a height field with any shape that touches it, once and under the same filters", () =>
  Effect.gen(function*() {
    const physics = Physics3D.define(zero)
    const { Studio, StudioLogic } = arena(physics,
      Body.at(Body.fixed({ shape: Shape.box(20, 0.1, 20), sensor: true }), { x: 0, y: 1, z: 0 }),
      Body.at(Body.fixed({ shape: land, groups: Groups.make(1, 2) }), Vec3.zero),
      Body.at(Body.fixed({ shape: Shape.sphere(0.5) }), { x: 2, y: 1, z: 1 }),
      Body.at(Body.fixed({ shape: land, groups: Groups.make(4) }), { x: 0, y: 0.1, z: 0 })
    )
    const story = yield* Story.simulate(StudioLogic)
    story.tick()
    const world = story.world(Studio)!
    const frame = world.resource(physics.frame)
    const [gate, first, stone, second] = world.rows(inspect).map(row => Entity.ref(row.entity))
    const y = surface(hills, 2, 1)
    for (const [shape, half] of [
      [Shape.box(0.4, 0.6, 0.4), 0.3], [Shape.capsule(0.4, 0.2), 0.4], [Shape.sphere(0.3), 0.3], [Shape.cylinder(0.6, 0.1), 0.3],
      [Shape.compound([{ shape: Shape.sphere(0.1) }, { shape: Shape.box(0.1, 0.6, 0.1) }]), 0.3]
    ] as const) {
      const found = (up: number, filter?: Physics3D.Filter) => frame.overlap(shape, { x: 2, y: y + up, z: 1 }, filter)
      assert.deepEqual(found(0), [gate, first, stone, second], shape.kind)
      assert.deepEqual(found(0, { sensors: "exclude" }), [first, stone, second])
      assert.deepEqual(found(0, { sensors: "only" }), [gate])
      assert.deepEqual(found(0, { sensors: "exclude", exclude: first! }), [stone, second])
      // Both sides must accept each other: the first ground takes members of 2 only.
      assert.deepEqual(found(0, { sensors: "exclude", groups: Groups.make(1, 1) }), [stone])
      assert.deepEqual(found(0, { sensors: "exclude", groups: Groups.make(2, 1) }), [first, stone])
      assert.deepEqual(found(0, { sensors: "exclude", groups: Groups.make(1, 4) }), [stone, second])
      assert.deepEqual(found(half + 3), [])
      assert.deepEqual(found(-half - 3), [])
      assert.ok(Object.isFrozen(found(0)))
    }
    // A plank lies clear of the ground while it is level, and dips into it when it is turned upright.
    const plank = Shape.box(0.1, 0.1, 3)
    const above = { x: -3, y: surface(hills, -3, 0) + 1, z: 0 }
    const upright = Quat.fromAxisAngle(Vec3.unitX, Math.PI / 2)
    assert.deepEqual(frame.overlap(plank, above, { sensors: "exclude" }), [])
    assert.deepEqual(frame.overlap(plank, { ...above, rotation: upright }, { sensors: "exclude" }), [first, second])
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("manifolds have the points and the normal of the contact on hills and between compound shapes", () =>
  Effect.gen(function*() {
    const physics = Physics3D.define()
    const tilt = Quat.fromAxisAngle(Vec3.unitZ, 0.1)
    const turn = Quat.fromAxisAngle(Vec3.unitY, Math.PI / 2)
    const flat = Shape.heightfield({ width: 9, depth: 9, columns: 9, rows: 9, height: () => 0.5 })
    const dumbbell = Shape.compound([
      { shape: Shape.capsule(0.2, 0.3), position: Vec3.unitX, rotation: Quat.fromAxisAngle(Vec3.unitX, Math.PI / 2) },
      { shape: Shape.sphere(0.3), position: Vec3.make(-1, 0, 0) }
    ])
    const crate = Body.dynamic({ shape: Shape.box(1, 1, 1), friction: 2 })
    const { Studio, StudioLogic } = arena(physics,
      Body.at(Body.fixed({ shape: flat, friction: 2 }), { x: 0, y: 1, z: 0, rotation: tilt }),
      Body.at(crate, { ...Vec3.add(Vec3.unitY, Quat.rotate(tilt, Vec3.make(0.3, 1.01, 0.2))), rotation: tilt }),
      Body.at(Body.fixed({ shape: Shape.box(9, 1, 9) }), { x: 20, y: -0.5, z: 0 }),
      Body.at(Body.dynamic({ shape: dumbbell }), { x: 20, y: 0.3, z: 0, rotation: turn }),
      // Its left edge touches first, and its right edge is still in the air.
      Body.at(crate, { x: 0, y: 5.5 + 0.09, z: 9, rotation: Quat.fromAxisAngle(Vec3.unitZ, 0.2) }),
      Body.at(Body.fixed({ shape: flat }), { x: 0, y: 4.5, z: 9 })
    )
    const story = yield* Story.simulate(StudioLogic)
    const between = (a: number, b: number) => {
      const world = story.world(Studio)!
      const refs = world.rows(inspect).map(row => Entity.ref(row.entity))
      return world.resource(physics.frame).manifolds(refs[a]!, refs[b]!)
    }
    story.tick(3)
    const edge = between(5, 4).flatMap(m => m.points)
    assert.ok(edge.length >= 2)
    for (const { x, y } of edge) {
      close(x, -0.4, 0.05)
      close(y, 5, 0.05)
    }
    story.tick(20)
    const up = Quat.rotate(tilt, Vec3.unitY)
    const ground = between(0, 1)
    const points = ground.flatMap(m => m.points)
    assert.ok(ground.length && ground.every(m => m.points.length && Object.isFrozen(m.points[0])))
    for (const { normal } of ground) close(Vec3.dot(normal, up), 1)
    for (const { normal } of between(1, 0)) close(Vec3.dot(normal, up), -1)
    const local = points.map(p => Quat.rotate(Quat.inverse(tilt), Vec3.subtract(p, Vec3.unitY)))
    for (const { y } of local) close(y, 0.5, 0.01)
    // Together they span the whole face of the box.
    for (const [axis, middle] of [["x", 0.3], ["z", 0.2]] as const) {
      close(Math.min(...local.map(p => p[axis])), middle - 0.5, 0.02)
      close(Math.max(...local.map(p => p[axis])), middle + 0.5, 0.02)
    }
    // The quarter turn puts the capsule at negative z, where it lies along x.
    for (const [list, sign] of [[between(2, 3), 1], [between(3, 2), -1]] as const) {
      for (const { normal } of list) close(normal.y, sign)
      const spots = list.flatMap(m => m.points)
      const [capsule, ball] = [spots.filter(p => p.z < 0), spots.filter(p => p.z > 0)]
      for (const { y } of spots) close(y, 0, 0.01)
      for (const { z } of capsule) close(z, -1, 0.01)
      close(Math.min(...capsule.map(p => p.x)), 19.9, 0.01)
      close(Math.max(...capsule.map(p => p.x)), 20.1, 0.01)
      assert.equal(ball.length, 1)
      close(ball[0]!.x, 20, 0.01)
      close(ball[0]!.z, 1, 0.01)
    }
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("a character walks up a hill and down again and keeps its feet on the ground", () =>
  Effect.gen(function*() {
    const physics = Physics3D.define()
    const hill = { width: 24, depth: 6, columns: 24, rows: 6, height: (x: number) => Scalar.cos(x * Math.PI / 12) * 2 }
    const walk = System.define("Walk", {
      phase: Phase.motion, read: { frame: physics.frame },
      query: Query.make({ write: { velocity: Body.Velocity }, read: { body: Body.Config } })
    }).make(({ rows, resources, dt }) => {
      rows.forEach(({ entity, body, velocity }) => {
        if (body.kind !== "kinematic") return
        const wanted = Vec3.make(4 * dt, -0.05, 0)
        const { movement } = Option.getOrElse(
          resources.frame.moveCharacter(Entity.ref(entity), wanted, { offset: 0.02, snap: 0.3, maxSlope: 0.8 }),
          () => ({ movement: Vec3.zero })
        )
        velocity.x = movement.x / dt
        velocity.y = movement.y / dt
        velocity.z = movement.z / dt
      })
    })
    const Studio = Scene.simulation({ name: "Studio", world: World.define({ ...physics, systems: [walk, ...physics.systems] }) })
    const StudioLogic = Studio.logic({
      init({ world }) {
        world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.heightfield(hill) }), Vec3.zero))
        const walker = Body.kinematic({ shape: Shape.capsule(1, 0.3) })
        world.spawn(Body.prefab, Body.at(walker, { x: -10, y: hill.height(-10) + 0.9, z: 0 }))
        return {}
      }
    })
    const story = yield* Story.simulate(StudioLogic)
    let top = -Infinity
    for (let i = 0; i < 400; i++) {
      story.tick()
      const { x, y } = story.world(Studio)!.rows(inspect)[1]!.pose
      top = Math.max(top, y)
      // On a slope the lowest point of the round end is not under its middle, so the gap below that is a little wider.
      if (i > 10) close(y - 0.8, surface(hill, x, 0), 0.09)
    }
    const { pose } = story.world(Studio)!.rows(inspect)[1]!
    assert.ok(top > 2.75)
    assert.ok(pose.x > 7 && pose.y < 0.5, `${pose.x}, ${pose.y}`)
  }).pipe(Effect.provide(Rapier3D.layer)))

/** Ten bodies that tumble down the hills. */
const tumble = () => arena(Physics3D.define(),
  Body.at(Body.fixed({ shape: land }), Vec3.zero),
  ...Array.from({ length: 10 }, (_, i) => Body.at(
    Body.dynamic({ shape: i % 2 ? Shape.box(0.7, 0.7, 0.7) : Shape.capsule(0.5, 0.3) }),
    { x: i % 5 * 1.8 - 4, y: 2 + i * 0.2, z: i % 3 - 1, angular: Vec3.make(i % 4, 0, 1) }
  ))
)

it.effect("a restored world on hills saves the same bytes as one that went on", () =>
  Effect.gen(function*() {
    const { Studio, StudioLogic } = tumble()
    const live = yield* Story.simulate(StudioLogic)
    live.tick(40)
    const joined = yield* Story.simulate(StudioLogic)
    joined.restore(live.checkpoint())
    for (let i = 0; i < 30; i++) {
      live.tick()
      joined.tick()
      assert.equal(joined.checkpoint(), live.checkpoint(), `tick ${live.state.tick}`)
    }
    assert.ok(live.world(Studio)!.rows(inspect).slice(1).filter(({ pose }) => pose.y > -1).length > 5)
  }).pipe(Effect.provide(Rapier3D.layer)))

it.live("a player who joins a match on hills late stays in sync", () =>
  Effect.gen(function*() {
    const { StudioLogic } = tumble()
    const options = { match: "hills", signature: "1", checkpointInterval: 5 }
    const server = yield* SessionHost.host(Session.online(StudioLogic, { room: "hills", seats: 1 }), options)
    for (let i = 0; i < 40; i++) yield* server.advance({})
    const [link, remote] = yield* Transport.pair()
    yield* server.serve("0", remote)
    const client = yield* SessionHost.join(StudioLogic, link, { ...options, player: "0" })
    // Every fifth tick has a digest, and a client whose world differs ends there with a `Desync`.
    for (let tick = 41; tick <= 60; tick++) {
      yield* client.tick()
      while (server.session.confirmed.tick < tick) {
        yield* Effect.sleep("1 millis")
        yield* server.advance()
      }
      while (client.session.confirmed.tick < tick) {
        yield* Effect.sleep("1 millis")
        yield* client.settle
      }
    }
    assert.equal(client.session.checkpoint(), server.session.checkpoint())
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("a height field refuses bad sizes, heights and uses, also from a changed save", () =>
  Effect.gen(function*() {
    const bad = (patch: Partial<Shape.HeightfieldOptions>) => assert.throws(() => Shape.heightfield({ ...hills, ...patch }))
    for (const size of [0, -1, NaN, Infinity, 1e-60, 1e20]) {
      bad({ width: size })
      bad({ depth: size })
    }
    for (const count of [0, -4, 1.5, NaN, 1e9]) {
      bad({ columns: count })
      bad({ rows: count })
    }
    bad({ columns: 257, rows: 256 })
    bad({ hight: 1 } as never)
    for (const height of [NaN, Infinity, 1e60, 1e20]) bad({ height: (x, z) => x > 5 && z > 3 ? height : 0 })

    // What a caller without types can do. The casts are the mistakes under test.
    const shape = land as never
    assert.throws(() => Body.dynamic({ shape }), /fixed body/)
    assert.throws(() => Body.kinematic({ shape }), /fixed body/)
    assert.throws(() => Body.fixed({ shape, sensor: true }), /fixed body/)
    assert.throws(() => Shape.compound([{ shape }]))
    const physics = Physics3D.define()
    const { Studio, StudioLogic } = arena(physics, Body.at(Body.fixed({ shape: land }), Vec3.zero))
    const story = yield* Story.simulate(StudioLogic)
    story.tick()
    const frame = story.world(Studio)!.resource(physics.frame)
    assert.throws(() => frame.overlap(shape, Vec3.zero), Schema.SchemaError)
    assert.throws(() => frame.castShape(shape, Vec3.unitY, down, 1), Schema.SchemaError)

    const save = story.checkpoint()
    const text = JSON.stringify(land.heights)
    assert.equal(save.split(text).length, 3, "the row of the body and the link of the solver")
    // The first height as NaN, as infinity and as 1.2e20, which Rapier does not survive. Then the wrong length and letters.
    const first = (text: string) => text + land.heights.slice(8)
    for (const heights of [
      first("AADAfwAA"), first("AACAfwAA"), first("eEzNYAAA"), "", land.heights.slice(4), "AAAA" + land.heights,
      "?" + land.heights.slice(1)
    ]) {
      // First the row alone, then both.
      for (const changed of [save.replace(text, JSON.stringify(heights)), save.replaceAll(text, JSON.stringify(heights))]) {
        assert.throws(() => story.restore(changed), Session.InvalidCheckpoint)
      }
    }
    for (const [from, to] of [
      ['"columns":12', '"columns":13'], ['"rows":7', '"rows":0'], ['"rows":7', '"rows":1e9'], ['"width":12', '"width":-12'],
      ['"kind":"fixed"', '"kind":"dynamic"']
    ] as const) {
      assert.ok(save.includes(from))
      assert.throws(() => story.restore(save.replace(from, to)), Session.InvalidCheckpoint)
    }
    story.restore(save)
    story.tick()
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("the inspector gets a coarse grid that lies on the hills instead of every triangle", () =>
  Effect.gen(function*() {
    const rotation = Quat.fromAxisAngle(Vec3.unitZ, 0.3)
    const large = { ...hills, columns: 120, rows: 70 }
    const { Studio, StudioLogic } = arena(Physics3D.define(),
      Body.at(Body.fixed({ shape: land }), { x: 1, y: 2, z: 3, rotation }),
      Body.at(Body.fixed({ shape: Shape.heightfield(large) }), Vec3.make(100, 0, 0)),
      Body.at(Body.fixed({ shape: Shape.box(1, 1, 1) }), Vec3.make(-100, 0, 0))
    )
    const story = yield* Story.simulate(StudioLogic)
    story.tick()
    const [{ vertices }] = Collisions.lines(Studio, story.world(Studio)) as [Collisions.Lines]
    const lines = Array.from({ length: vertices.length / 6 }, (_, i) =>
      [Vec3.make(vertices[6 * i]!, vertices[6 * i + 1]!, vertices[6 * i + 2]!),
        Vec3.make(vertices[6 * i + 3]!, vertices[6 * i + 4]!, vertices[6 * i + 5]!)] as const)
    // Every line of the small field: 8 rows of 12 cells and 13 columns of 7.
    const small = lines.filter(([a]) => Math.abs(a.x) < 50)
    assert.equal(small.length, 8 * 12 + 13 * 7)
    const inside = (p: Vec3.Vec3) => Quat.rotate(Quat.inverse(rotation), Vec3.subtract(p, Vec3.make(1, 2, 3)))
    for (const p of small.flat().map(inside)) close(p.y, surface(hills, p.x, p.z), 0.001)
    const wide = lines.filter(([a]) => a.x > 50)
    assert.equal(wide.length, 25 * 120 + 31 * 70, "every third row and every fourth column")
    // Halfway between two corners as well, so no line cuts through a hill.
    for (const [a, b] of wide) {
      const { x, y, z } = Vec3.lerp(a, b, 0.5)
      close(y, surface(large, x - 100, z), 0.002)
    }
    assert.ok(lines.filter(([a]) => a.x < -50).length >= 12, "the box keeps its edges")
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("collision masks are mutual and a fast kinematic sensor crossing retains both substeps", () =>
  Effect.gen(function*() {
    const physics = Physics3D.define({ ...zero, substeps: 8 })
    const gate = Body.fixed({ shape: Shape.box(5, 5, 0.4), sensor: true, groups: Groups.make(1, 2) })
    const pass = (member: number, filter: number) => Body.at(Body.kinematic({
      shape: Shape.sphere(0.25), groups: Groups.make(member, filter)
    }), { x: 0, y: 0, z: -2, vz: 240 })
    const { Studio, StudioLogic } = arena(physics, Body.at(gate, Vec3.zero), pass(2, 1), pass(4, 1), pass(2, 4))
    const story = yield* Story.simulate(StudioLogic)
    story.tick()
    assert.deepEqual(story.emitted, [])
    const contacts = story.world(Studio)!.resource(physics.frame).contacts
    assert.deepEqual(contacts.map(c => [c.a.index, c.b.index, c.phase]), [[0, 1, "begin"], [0, 1, "end"]])
    assert.ok(contacts[0]!.substep < contacts[1]!.substep)
    story.tick()
    assert.deepEqual(story.world(Studio)!.resource(physics.frame).contacts, [])
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("direct edits, angular velocity and linear and torque impulses cross the physics phase exactly once", () =>
  Effect.gen(function*() {
    const physics = Physics3D.define(zero)
    const turn = Quat.fromAxisAngle(Vec3.unitZ, Math.PI / 2)
    const move = System.define("Move", {
      phase: Phase.motion, query: Query.make({ write: { p: Body.Pose, v: Body.Velocity, i: Body.Impulse } })
    }).make(({ tick, rows }) => {
      rows.forEach(({ p, v, i }) => {
        if (tick === 1) {
          v.z = 1
          i.z = 2
          i.angularY = 0.5
        }
        if (tick === 3) {
          p.z = 5
          p.qx = p.qy = 0
          p.qz = turn.z
          p.qw = turn.w
          v.z = v.angularY = 0
        }
      })
    })
    const world = World.define({ ...physics, systems: [...physics.systems, move] })
    const Studio = Scene.simulation({ name: "Studio", world })
    const StudioLogic = Studio.logic({
      init({ world }) {
        world.spawn(Body.prefab, Body.at(Body.dynamic({ shape: Shape.box(1, 1, 1) }), Vec3.zero))
        return {}
      }
    })
    const story = yield* Story.simulate(StudioLogic)
    story.tick()
    const row = story.world(Studio)!.rows(inspect)[0]!
    close(row.velocity.z, 3)
    close(row.velocity.angularY, 3)
    close(row.pose.z, 0.05)
    assert.ok(row.pose.qy > 0)
    assert.deepEqual(row.impulse, Body.motion())
    story.tick()
    close(story.world(Studio)!.rows(inspect)[0]!.velocity.angularY, 3)
    close(story.world(Studio)!.rows(inspect)[0]!.pose.z, 0.1)
    story.tick()
    const third = story.world(Studio)!.rows(inspect)[0]!
    close(third.pose.z, 5)
    close(Quat.rotate(Body.rotation(third.pose), Vec3.unitX).y, 1)
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("3D body changes and recycled entity slots end old contacts before starting new ones", () =>
  Effect.gen(function*() {
    const physics = Physics3D.define(zero)
    const ball = Body.at(Body.dynamic({ shape: Shape.sphere(0.3) }), Vec3.zero)
    const seen: [number, string, number][] = []
    const read = System.define("Read", { phase: Phase.contacts, read: { frame: physics.frame } })
      .make(({ resources, tick }) => {
        for (const e of resources.frame.contacts) seen.push([tick, e.phase, e.b.generation])
      })
    const world = World.define({ ...physics, systems: [read, ...physics.systems] })
    const Studio = Scene.simulation({ name: "Studio", world })
    const StudioLogic = Studio.logic({
      init({ world }) {
        world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.box(3, 3, 3), sensor: true }), Vec3.zero))
        world.spawn(Body.prefab, ball)
        return {}
      },
      step($) {
        if ($.tick === 1) return $.write(world => void world.despawn(world.rows(inspect)[1]!.entity))
        if ($.tick === 2) return $.write(world => void world.spawn(Body.prefab, ball))
        if ($.tick === 3) {
          return $.write(world => {
            world.set(world.rows(inspect)[1]!.entity, Body.Config, Body.dynamic({ shape: Shape.box(1, 1, 1) }))
          })
        }
        return $
      }
    })
    let story = yield* Story.simulate(StudioLogic)
    for (let i = 0; i < 5; i++) {
      story.tick()
      const saved = story.checkpoint()
      story = yield* Story.simulate(StudioLogic)
      story.restore(saved)
    }
    assert.deepEqual(seen, [[1, "begin", 1], [2, "end", 1], [3, "begin", 2], [4, "end", 2], [4, "begin", 2], [5, "stay", 2]])
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("bad rotations, illegal impulses and a later system failure leave the original solver usable", () =>
  Effect.gen(function*() {
    const physics = Physics3D.define()
    const Keys = Input.actions("Physics3d", {
      Spin: Input.button([Input.key("KeyS")]),
      Broken: Input.button([Input.key("KeyB")]),
      Fail: Input.button([Input.key("KeyF")])
    })
    const edit = System.define("Edit", {
      phase: Phase.intent, actions: { Spin: Keys.Spin, Broken: Keys.Broken },
      query: Query.make({ write: { p: Body.Pose, i: Body.Impulse } })
    }).make(({ seats, rows }) => {
      const spin = seats.some(seat => seat.input.Spin)
      const broken = seats.some(seat => seat.input.Broken)
      rows.forEach(({ p, i }) => {
        if (spin) i.angularZ = 1
        if (broken) p.qw = 0
      })
    })
    const fail = System.define("Fail", { phase: Phase.cleanup, actions: { Fail: Keys.Fail } }).make(({ seats }) => {
      if (seats.some(seat => seat.input.Fail)) throw new Error("After physics")
    })
    const world = World.define({ ...physics, systems: [edit, ...physics.systems, fail] })
    const Studio = Scene.simulation({
      name: "Studio", world, input: { Spin: Keys.Spin, Broken: Keys.Broken, Fail: Keys.Fail }
    })
    const StudioLogic = Studio.logic({
      init({ world }) {
        world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.sphere(0.5) }), Vec3.zero))
        world.spawn(Body.prefab, Body.at(Body.dynamic({ shape: Shape.box(1, 1, 1) }), Vec3.make(0, 3, 0)))
        return {}
      }
    })
    const start = yield* Story.simulate(StudioLogic)
    start.tick()
    const before = start.checkpoint()
    const ahead = yield* Story.simulate(StudioLogic)
    ahead.restore(before)
    ahead.tick()
    const after = ahead.checkpoint()
    for (const action of [Keys.Spin, Keys.Broken, Keys.Fail]) {
      const story = yield* Story.simulate(StudioLogic)
      story.restore(before)
      story.hold(Player.Id.make("0"), action, true)
      assert.throws(() => story.tick(), /Only dynamic|nonzero quaternion|After physics/)
      assert.equal(story.checkpoint(), before)
      story.hold(Player.Id.make("0"), action, false)
      story.tick()
      assert.equal(story.checkpoint(), after)
    }
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("corrupt, foreign and incompatible 3D snapshots are rejected and closed engines free native state", () => Effect.gen(function*() {
  const ball = Body.at(Body.dynamic({ shape: Shape.sphere(0.5) }), { ...Vec3.zero, angular: Vec3.unitY })
  const physics = Physics3D.define()
  const { Studio, StudioLogic } = arena(physics, ball)
  const { frame, story, save } = yield* Effect.gen(function*() {
    const story = yield* Story.simulate(StudioLogic)
    story.tick()
    const frame = story.world(Studio)!.resource(physics.frame)
    const save = story.checkpoint()
    const json = JSON.parse(save)
    const info = json.nodes[0].world.resources[0]
    assert.equal(info.solver, "rapier3d/0.21.0/2")
    for (const patch of [{ solver: "rapier2d/0.21.0/2" }, { bytes: "invalid" }, { checksum: 0 }, { links: [] }]) {
      json.nodes[0].world.resources[0] = { ...info, ...patch }
      assert.throws(() => story.restore(JSON.stringify(json)), Session.InvalidCheckpoint)
    }
    const other = Physics3D.define(zero)
    for (const settings of [other, Physics3D.define({ lengthUnit: 0.05 })]) {
      const strange = yield* Story.simulate(arena(settings, ball).StudioLogic)
      assert.throws(() => strange.restore(save), Session.InvalidCheckpoint)
    }
    assert.throws(() => World.define(other).initial(w => w.setResource(other.frame, frame)))
    return { frame, story, save }
  }).pipe(Effect.provide(Rapier3D.layer))
  assert.throws(() => frame.point(Vec3.zero), /scope has closed/)
  assert.throws(() => story.tick(), /scope has closed/)
  assert.equal(story.checkpoint(), save)
}))

it.effect("a 3D world that has not ticked needs no solver, and a save carries on under another layer", () =>
  Effect.gen(function*() {
    const spin = Body.at(Body.dynamic({ shape: Shape.box(1, 2, 3) }), { ...Vec3.zero, angular: Vec3.unitY })
    const physics = Physics3D.define({ lengthUnit: 0.5 })
    const { Studio, StudioLogic } = arena(physics, spin)
    // What a caller without types can do. The cast is the mistake under test.
    const untyped = yield* Story.simulate(StudioLogic) as Effect.Effect<Story.Story>
    assert.deepEqual(untyped.world(Studio)!.resource(physics.frame).point(Vec3.zero), [])
    assert.throws(() => untyped.tick(), /Physics3D\.Engine is missing\..*Rapier3D\.layer/)

    const play = (ticks: number, saved?: string) => Effect.gen(function*() {
      const story = yield* Story.simulate(StudioLogic)
      if (saved) story.restore(saved)
      story.tick(ticks)
      return story.checkpoint()
    }).pipe(Effect.provide(Rapier3D.layer))
    const [first, steady] = yield* Effect.all([play(2), play(3)], { concurrency: 2 })
    assert.equal(yield* play(1, first), steady)
  }))

it.effect("invalid 3D shapes, body options, engine settings and undeclared events fail early", () =>
  Effect.gen(function*() {
    assert.throws(() => Shape.box(1, 1, 0))
    assert.throws(() => Shape.capsule(1, NaN))
    assert.throws(() => Shape.cylinder(1, 1e-60))
    assert.throws(() => Shape.cone(-2, 1))
    assert.throws(() => Shape.sphere(Infinity))
    assert.throws(() => Shape.compound([]))
    assert.throws(() => Shape.compound([{ shape: Shape.sphere(1), rotation: { ...Vec3.zero, w: 0 } }]))
    assert.throws(() => Body.dynamic({ shape: Shape.box(1, 1, 1), density: -1 }))
    assert.throws(() => Physics3D.define({ substeps: 65 }))
    assert.throws(() => Physics3D.define({ gravity: { x: 0, y: 0, z: 1e50 } }))
    for (const lengthUnit of [0, -1, 1e-50, 1e50, NaN]) {
      assert.throws(() => Physics3D.define({ lengthUnit }), RangeError)
    }
    assert.doesNotThrow(() => arena(Physics3D.define({})))
  }))

const red = Player.Id.make("red")
const blue = Player.Id.make("blue")
const roster = [red, blue]
const empty: Input.Frame = { actions: {}, groups: [], messages: [] }

it.effect("a late push rewinds the 3D host and client to the same solver, poses and contact history", () =>
  Effect.gen(function*() {
    const open = Session.run(Session.online(DominoRunLogic, { room: "domino", seats: 2 }), {
      role: "client", authority: blue, maxPrediction: 40
    })
    /** One member's frame carrying the push, as it looks once it has crossed a network. */
    const framed = Effect.gen(function*() {
      const source = yield* open
      source.press(red, Tabletop.Push)
      return JSON.parse(JSON.stringify(source.outgoing(red, empty))) as Input.Frame
    })
    const push = yield* framed
    const pushed = 1
    const length = 36
    const play = (game: Session.Running, through: number) => Effect.gen(function*() {
      for (let tick = 1; tick <= through; tick++) {
        game.line.enroll(tick, roster)
        game.line.submit(tick, blue, empty)
        game.line.submit(tick, red, tick === pushed ? push : empty)
        game.line.advance()
        yield* game.confirm(tick)
      }
    })
    const clean = yield* open
    yield* play(clean, length)
    assert.ok((clean.confirmed.nodes[0]!.model as { readonly impacts: number }).impacts > 0)

    // The same match, with the push and every tick after it predicted before red's frame lands.
    const slow = yield* open
    for (let tick = 1; tick <= length; tick++) {
      slow.line.enroll(tick, roster)
      slow.line.submit(tick, blue, empty)
      slow.line.advance()
    }
    // Nothing tipped the first tile, so the row is still standing in the prediction.
    assert.equal((slow.state.nodes[0]!.model as { readonly impacts: number }).impacts, 0)
    const predicted = slow.checkpoint()
    for (let tick = 1; tick <= length; tick++) {
      slow.line.submit(tick, red, tick === pushed ? push : empty)
    }
    yield* slow.confirm(length)
    assert.ok(slow.progress().rollbacks > 0)
    // Every tick from the push on was simulated twice, solver and contact history included.
    assert.notEqual(predicted, slow.checkpoint())
    assert.equal(slow.checkpoint(), clean.checkpoint())
  }).pipe(Effect.provide(Rapier3D.layer)))

it.effect("the full domino chain finishes from a mid-turn checkpoint on a fresh engine and resets", () => Effect.gen(function*() {
  const run = (saved?: string) => Effect.gen(function*() {
    const story = yield* Story.simulate(DominoRunLogic, { roster: [red] })
    const model = () => story.model(DominoRun)!
    if (saved) story.restore(saved)
    else {
      story.raise(red, Tabletop.Push)
      story.tick()
      assert.equal(model().impacts, 0, "standing tiles should be outside the contact prediction distance")
    }
    // The first bend starts after the opening row of 15 tiles.
    while (story.state.tick < 120 && model().fallen < 18) story.tick()
    assert.ok(model().fallen >= 18 && model().fallen < 21)
    const turn = story.checkpoint()
    while (story.state.tick < 4 * 60 && model().fallen < count) story.tick()
    assert.equal(model().fallen, count)
    assert.ok(model().impacts >= count - 1)
    story.raise(red, Tabletop.Reset)
    const finish = story.checkpoint()
    story.tick()
    assert.deepEqual(model(), { running: false, elapsed: 0, fallen: 0, impacts: 0 })
    for (const { pose } of story.world(DominoRun)!.rows(tiles)) close(pose.y, 0.025)
    return { turn, finish }
  }).pipe(Effect.provide(Rapier3D.layer))
  const live = yield* run()
  const restored = yield* run(live.turn)
  assert.ok(restored.turn === live.turn)
  assert.ok(restored.finish === live.finish)
}))
