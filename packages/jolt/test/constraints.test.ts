import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Option } from "effect"
import { Node } from "arcadekit"
import { type Component, Entity, Query, type Resource, World } from "arcadekit/ecs"
import { Vec3 } from "arcadekit/math"
import { Body, Joint, Physics3D, Shape } from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Jolt3D } from "@arcadekit/jolt/3d"

const parent = { index: 0, generation: 1 }
const poses = Query.make({ read: Body.parts })
/** A game that is one world. */
const studio = <C extends Component.Any, R extends Resource.Any>(
  world: World.World<C, R>, setup: (world: World.Writer<C, R>) => undefined
) => Node.simulation(Node.Service<{ readonly Studio: true }>()("Studio", {
  make: () => Effect.map(World.add("World", world, setup), held => held.view)
}))

it("joint rules reject a spring without stiffness and an anchor that is not finite", () => {
  assert.throws(() => Joint.spring({ parent, stiffness: 0, damping: 1, length: 2 }))
  assert.throws(() => Joint.rope({ parent, length: 1, anchor: { x: NaN, y: 0, z: 0 } }))
})

it.effect("3D constraints, motor limits and contacts resume on a fresh solver", () => Effect.gen(function*() {
  // Each run has a solver of its own.
  const run = (saved?: string) => Effect.gen(function*() {
    const Rig = studio(World.define(Physics3D.define()), world => {
      const pin = Body.fixed({ shape: Shape.sphere(.05) })
      const ball = Shape.sphere(.1)
      const list = [
        Joint.fixed({ parent, anchor: Vec3.unitY }),
        Joint.revolute({ parent, axis: Vec3.unitZ, anchor: Vec3.unitY, motor: { speed: 2, factor: 10000 }, limits: [-.5, .5] }),
        Joint.prismatic({ parent, axis: Vec3.unitY, limits: [-1.5, -.5] }),
        Joint.spherical({ parent, anchor: Vec3.unitY }), Joint.rope({ parent, length: 1 }),
        Joint.spring({ parent, length: 1, stiffness: 25, damping: 2 })
      ]
      for (const [i, joint] of list.entries()) {
        const anchor = world.spawn(Body.prefab, Body.at(pin, { x: i * 4, y: 0, z: 0 }))
        const joints = [{ ...joint, parent: Entity.ref(anchor) }]
        world.spawn(Body.prefab, Body.at(Body.dynamic({ shape: ball, joints }), { x: i * 4, y: -1, z: 0 }))
      }
    })
    const story = yield* Story.simulate(Rig)
    if (saved) story.restore(saved)
    while (story.state.tick < 20) story.tick()
    const mid = story.checkpoint()
    while (story.state.tick < 100) story.tick()
    const rows = story.read(view => view).rows(poses)
    assert.ok(Math.abs(rows[1]!.pose.y + 1) < .002)
    assert.ok(Math.abs(rows[3]!.pose.x - 4) > .2 && Math.abs(rows[3]!.pose.x - 4) < .6)
    assert.ok(Math.abs(rows[5]!.pose.y + 1.5) < .01)
    for (const i of [7, 9, 11]) assert.ok(Math.abs(rows[i]!.pose.y + 1) < .05)
    return { mid, end: story.checkpoint() }
  }).pipe(Effect.provide(Jolt3D.layer))
  const { mid, end } = yield* run()
  assert.equal((yield* run(mid)).end, end)
}))

it.effect("3D character sweeps return world contacts without pushing obstacles or retaining controllers", () =>
  Effect.gen(function*() {
    const p = Physics3D.define({ gravity: Vec3.zero })
    const Sweep = studio(World.define(p), world => {
      world.spawn(Body.prefab, Body.at(Body.kinematic({ shape: Shape.capsule(.5, .25) }), Vec3.zero))
      world.spawn(Body.prefab, Body.at(Body.dynamic({ shape: Shape.box(3, 3, 1) }), { x: 0, y: 0, z: 2 }))
    })
    const live = yield* Story.simulate(Sweep)
    live.tick()
    const frame = live.read(view => view).resource(p.frame)
    const checkpoint = live.checkpoint()
    for (let i = 0; i < 25; i++) {
      const result = Option.getOrThrow(frame.moveCharacter(parent, { x: .5, y: 0, z: 4 }, {
        offset: .02, slide: true, up: Vec3.unitY, maxSlope: .65, minSlide: .8, step: { height: .2, width: .2 }
      }))
      assert.ok(Math.abs(result.movement.z - 1.23) < .01)
      assert.ok(Math.abs(result.movement.x - .5) < .01)
      assert.ok(result.collisions[0]!.normal.z < -.99)
    }
    live.tick()
    const restored = yield* Story.simulate(Sweep)
    restored.restore(checkpoint)
    restored.tick()
    assert.equal(restored.checkpoint(), live.checkpoint())
    assert.equal(live.read(view => view).rows(poses)[1]!.pose.z, 2)
  }).pipe(Effect.provide(Jolt3D.layer)))
