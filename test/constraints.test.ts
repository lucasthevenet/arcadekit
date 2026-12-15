import { strict as assert } from "node:assert"
import { test } from "node:test"
import { Effect, Option, Schema } from "effect"
import { Scene, Tick } from "arcadekit"
import { Entity, Query, World } from "arcadekit/ecs"
import { Body, Joint, Rapier2D, Shape } from "arcadekit/physics2d"
import { Body as B3, Joint as J3, Rapier3D, Shape as S3 } from "arcadekit/physics3d"
import { Vec3 } from "arcadekit/math"

const base = { name: "Constraints", clock: Tick.fixed(60), model: Schema.Int }
const parent = { index: 0, generation: 1 }
const all = Query.make({ read: Body.parts })
const poses = Query.make({ read: B3.parts })

test("joint rules reject invalid axes, limits, stiffness, anchors and body IDs", () => {
  assert.throws(() => Joint.prismatic({ parent, axis: { x: 0, y: 0 } }))
  assert.throws(() => Joint.revolute({ parent, limits: [1, -1] }))
  assert.throws(() => J3.spring({ parent, stiffness: 0, damping: 1, length: 2 }))
  assert.throws(() => J3.rope({ parent, length: 1, anchor: { x: NaN, y: 0, z: 0 } }))
  assert.throws(() => Joint.fixed({ parent: { ...parent, generation: 0 } }))
  assert.throws(() => Joint.revolute({ parent, motor: { speed: 1, factor: -1 } }))
})

test("revolute joints survive a body rebuild and rollback but never follow a recycled slot", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const p = yield* Rapier2D.make({ substeps: 2 })
    const pin = Body.fixed({ shape: Shape.circle(0.1) })
    const scene = Scene.define({ ...base, world: World.define(p) }).logic({
      init({ world }) {
        const anchor = world.spawn(Body.prefab, Body.at(pin, { x: 0, y: 0 }))
        world.spawn(Body.prefab, Body.at(Body.dynamic({
          shape: Shape.circle(0.2), joints: [Joint.revolute({ parent: anchor, anchor: { x: -2, y: 0 } })]
        }), { x: 2, y: 0 }))
        return 0
      },
      step($) {
        const anchor = $.world.rows(all)[0]!.entity
        if ($.tick === 10) $.world.set(anchor, Body.Config, Body.fixed({ shape: Shape.circle(0.2) }))
        if ($.tick === 60) $.world.despawn(anchor)
        if ($.tick === 61) $.world.spawn(Body.prefab, Body.at(pin, { x: 7, y: 0 }))
        return $.model
      }
    })
    let s = scene.initial({})
    for (let i = 0; i < 30; i++) s = scene.step(s).state
    let copy = yield* scene.restore(scene.checkpoint(s))
    for (let i = 31; i <= 150; i++) {
      s = scene.step(s).state
      copy = scene.step(copy).state
      assert.equal(scene.checkpoint(copy), scene.checkpoint(s))
      if (i === 59) {
        const { x, y } = s.world.rows(all)[1]!.pose
        assert.ok(Math.abs(Math.hypot(x, y) - 2) < 0.002)
      }
    }
    const [newPin, ball] = s.world.rows(all)
    assert.equal(newPin!.entity.generation, 2)
    assert.ok(ball!.pose.y < -5)
  }))))

test("3D constraints, motor limits and contacts resume on a fresh solver", async () => {
  const run = (saved?: string) => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const p = yield* Rapier3D.make()
    const scene = Scene.define({ ...base, world: World.define(p) }).logic({
      init({ world }) {
        const pin = B3.fixed({ shape: S3.sphere(.05) })
        const ball = S3.sphere(.1)
        const list = [
          J3.fixed({ parent, anchor: Vec3.unitY }),
          J3.revolute({ parent, axis: Vec3.unitZ, anchor: Vec3.unitY, motor: { speed: 2, factor: 10000 }, limits: [-.5, .5] }),
          J3.prismatic({ parent, axis: Vec3.unitY, limits: [-1.5, -.5] }),
          J3.spherical({ parent, anchor: Vec3.unitY }), J3.rope({ parent, length: 1 }),
          J3.spring({ parent, length: 1, stiffness: 25, damping: 2 })
        ]
        for (const [i, joint] of list.entries()) {
          const anchor = world.spawn(B3.prefab, B3.at(pin, { x: i * 4, y: 0, z: 0 }))
          const joints = [{ ...joint, parent: Entity.ref(anchor) }]
          world.spawn(B3.prefab, B3.at(B3.dynamic({ shape: ball, joints }), { x: i * 4, y: -1, z: 0 }))
        }
        return 0
      }
    })
    let state = saved ? yield* scene.restore(saved) : scene.initial({})
    while (state.tick < 20) state = scene.step(state).state
    const mid = scene.checkpoint(state)
    while (state.tick < 100) state = scene.step(state).state
    const rows = state.world.rows(poses)
    assert.ok(Math.abs(rows[1]!.pose.y + 1) < .002)
    assert.ok(Math.abs(rows[3]!.pose.x - 4) > .2 && Math.abs(rows[3]!.pose.x - 4) < .6)
    assert.ok(Math.abs(rows[5]!.pose.y + 1.5) < .01)
    for (const i of [7, 9, 11]) assert.ok(Math.abs(rows[i]!.pose.y + 1) < .05)
    return { mid, end: scene.checkpoint(state) }
  })))
  const { mid, end } = await run()
  assert.equal((await run(mid)).end, end)
})

test("kinematic motion detects floor and wall, ignores sensors and can filter an obstacle", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const p = yield* Rapier2D.make()
    const scene = Scene.define({ ...base, world: World.define(p) }).logic({
      init({ world }) {
        world.spawn(Body.prefab, Body.at(Body.kinematic({ shape: Shape.circle(.5) }), { x: 0, y: .51 }))
        world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.box(10, 1) }), { x: 0, y: -.5 }))
        world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.box(1, 3) }), { x: 2, y: 1 }))
        world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.box(.1, 3), sensor: true }), { x: 1, y: 1 }))
        return 0
      }
    })
    const s = scene.step(scene.initial({})).state
    const saved = scene.checkpoint(s)
    const frame = s.world.resource(p.frame)
    const [hero, floor, wall] = s.world.rows(all).map(r => Entity.ref(r.entity))
    const result = Option.getOrThrow(frame.moveCharacter(hero!, { x: 3, y: -.1 }, { snap: .2 }))
    assert.ok(result.grounded)
    assert.ok(Math.abs(result.movement.x - .99) < .01)
    assert.ok(result.collisions.some(c => c.entity.index === wall!.index))
    const free = Option.getOrThrow(frame.moveCharacter(hero!, { x: 3, y: 0 }, { exclude: wall! }))
    assert.ok(Math.abs(free.movement.x - 3) < .001)
    assert.ok(Option.isNone(frame.moveCharacter({ ...hero!, generation: 7 }, { x: 1, y: 0 })))
    assert.throws(() => frame.moveCharacter(floor!, { x: 1, y: 0 }))
    assert.throws(() => frame.moveCharacter(hero!, { x: 1, y: 0 }, { snap: -1 }))
    const restored = yield* scene.restore(saved)
    assert.deepEqual(restored.world.resource(p.frame).moveCharacter(hero!, { x: 3, y: -.1 }, { snap: .2 }).pipe(Option.getOrThrow), result)
    assert.equal(scene.checkpoint(s), saved)
  }))))

test("3D character sweeps return world contacts without pushing obstacles or retaining controllers", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const p = yield* Rapier3D.make({ gravity: Vec3.zero })
    const scene = Scene.define({ ...base, world: World.define(p) }).logic({
      init({ world }) {
        world.spawn(B3.prefab, B3.at(B3.kinematic({ shape: S3.capsule(.5, .25) }), Vec3.zero))
        world.spawn(B3.prefab, B3.at(B3.dynamic({ shape: S3.box(3, 3, 1) }), { x: 0, y: 0, z: 2 }))
        return 0
      }
    })
    const live = scene.step(scene.initial({})).state
    const frame = live.world.resource(p.frame)
    const checkpoint = scene.checkpoint(live)
    for (let i = 0; i < 25; i++) {
      const result = Option.getOrThrow(frame.moveCharacter(parent, { x: .5, y: 0, z: 4 }, {
        offset: .02, slide: true, up: Vec3.unitY, maxSlope: .65, minSlide: .8, step: { height: .2, width: .2 }
      }))
      assert.ok(Math.abs(result.movement.z - 1.23) < .01)
      assert.ok(Math.abs(result.movement.x - .5) < .01)
      assert.ok(result.collisions[0]!.normal.z < -.99)
    }
    const next = scene.step(live).state
    const restored = yield* scene.restore(checkpoint)
    assert.equal(scene.checkpoint(next), scene.checkpoint(scene.step(restored).state))
    assert.equal(next.world.rows(poses)[1]!.pose.z, 2)
  }))))
