import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import { Input, Player, Scene, Session } from "arcadekit"
import { Entity, Query, World } from "arcadekit/ecs"
import { Body, Joint, Physics2D, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Body as B3, Joint as J3, Physics3D, Shape as S3 } from "arcadekit/physics/3d"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { Quat, Scalar, Vec3 } from "arcadekit/math"
import { SessionHost } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"

const parent = { index: 0, generation: 1 }
const all = Query.make({ read: Body.parts })
const poses = Query.make({ read: B3.parts })

it("joint rules reject invalid axes, limits, stiffness, anchors and body IDs", () => {
  assert.throws(() => Joint.prismatic({ parent, axis: { x: 0, y: 0 } }))
  assert.throws(() => Joint.revolute({ parent, limits: [1, -1] }))
  assert.throws(() => J3.spring({ parent, stiffness: 0, damping: 1, length: 2 }))
  assert.throws(() => J3.rope({ parent, length: 1, anchor: { x: NaN, y: 0, z: 0 } }))
  assert.throws(() => Joint.fixed({ parent: { ...parent, generation: 0 } }))
  assert.throws(() => Joint.revolute({ parent, motor: { speed: 1, factor: -1 } }))
})

it("limits and muscles that a solver cannot hold are refused", () => {
  const ball = (options: object) => () => J3.spherical({ parent, ...options } as never)
  const pull = { target: Quat.identity, strength: 1 }, wide = Math.PI - .001
  for (const options of [
    { axis: Vec3.zero }, { axis: { x: 0, y: NaN, z: 1 } }, { rotation: { ...Vec3.zero, w: 0 } }, { rotation: Vec3.unitX },
    ...[-.1, Math.PI, 4, NaN, Infinity, Math.PI - 1e-9].map(swing => ({ limits: { swing } })),
    ...[[.1, -.1], [-4, 0], [0, 4], [-Math.PI, Math.PI], [NaN, 1], [0], [0, 1, 2], 1].map(twist => ({ limits: { twist } })),
    { limits: { tilt: 1 } }, { limits: [0, 1] }, { limit: { swing: 1 } }, { motor: { speed: 1, factor: 1 } },
    ...[{ target: 1 }, { target: { ...Vec3.zero, w: 0 } }, { strength: -1 }, { strength: NaN }, { strength: Infinity }, { strength: 1e50 },
      { stiffness: -1 }, { damping: -1 }, { stiffness: Infinity }, { speed: 1 }].map(wrong => ({ motor: { ...pull, ...wrong } })),
    { motor: { target: Quat.identity } }, { motor: { strength: 1 } }
  ]) assert.throws(ball(options), JSON.stringify(options))
  for (const options of [
    {}, { axis: Vec3.unitZ, rotation: Quat.fromAxisAngle(Vec3.unitX, 1) }, { limits: {} }, { limits: { swing: 0, twist: [0, 0] } },
    { limits: { swing: wide, twist: [-wide, wide] } }, { limits: { twist: [-Math.PI, 0] } },
    { motor: { ...pull, strength: 0, stiffness: 0, damping: 0 } }
  ]) assert.doesNotThrow(ball(options), JSON.stringify(options))
  for (const motor of [
    { target: 1 }, { target: NaN, strength: 1 }, { target: 1, strength: -1 }, { target: 1, strength: 1, factor: 1 },
    { target: 1, strength: 1, speed: 1 }, { speed: 1 }, { target: Quat.identity, strength: 1 }, { target: 1, strength: 1, stiffness: -1 }
  ]) {
    assert.throws(() => Joint.revolute({ parent, motor: motor as never }))
    assert.throws(() => Joint.prismatic({ parent, axis: { x: 1, y: 0 }, motor: motor as never }))
    assert.throws(() => J3.revolute({ parent, axis: Vec3.unitX, motor: motor as never }))
    assert.throws(() => J3.prismatic({ parent, axis: Vec3.unitX, motor: motor as never }))
  }
})

it("an error says what is wrong with a limit or a motor, and nothing about the other kind of motor", () => {
  const axis = Vec3.unitX, ball = J3.spherical({ parent })
  const [knee, arm, flipper] = [
    B3.dynamic({ shape: S3.sphere(1), joints: [J3.revolute({ parent, axis })] }), B3.dynamic({ shape: S3.sphere(1), joints: [ball] }),
    Body.dynamic({ shape: Shape.circle(1), joints: [Joint.revolute({ parent })] })
  ]
  const wrong: readonly [string, (motor: never) => unknown, unknown][] = [
    ["strength", motor => J3.revolute({ parent, axis, motor }), { target: 1, strength: -5 }],
    ["strength", motor => Joint.prismatic({ parent, axis: { x: 1, y: 0 }, motor }), { target: 1 }],
    ["strength", motor => B3.drive(knee, motor), { target: 1, strength: -5 }],
    ["strength", motor => Body.drive(flipper, motor), { target: 1 }],
    ["strength", motor => B3.drive(arm, motor), { target: Quat.identity, strength: -5 }],
    ["target", motor => B3.drive(knee, motor), { target: NaN, strength: 5 }],
    ["target", motor => B3.drive(knee, motor), { strength: 0 }],
    ["factor", motor => B3.drive(knee, motor), { speed: 1, factor: 0 }],
    ["factor", motor => Joint.revolute({ parent, motor }), { speed: 1 }]
  ]
  for (const [key, make, motor] of wrong) assert.throws(() => make(motor as never), (error: Error) => {
    assert.deepEqual(error.message.match(/"[a-z]+"(?=\])/g), [`"${key}"`], error.message)
    return true
  })
  for (const [make, message] of [
    [() => J3.spherical({ parent, limits: { swing: 60 } }), /radians from 0 to below π/],
    [() => J3.spherical({ parent, limits: { twist: [-45, 45] } }), /\[lowest, highest\] in radians within -π and π/],
    [() => J3.revolute({ parent, axis, limits: [1, -1] }), /\[lowest, highest\]/],
    [() => J3.revolute({ parent, axis: Vec3.zero }), /axis that is not 0/],
    [() => Joint.prismatic({ parent, axis: { x: 0, y: 0 } }), /axis that is not 0/]
  ] as const) assert.throws(make, message)
})

it("drive replaces the motor of one joint and leaves the body it got alone", () => {
  const hinge = J3.revolute({ parent, axis: Vec3.unitX, limits: [-1, 1] }), rope = J3.rope({ parent, length: 1 })
  const ball = J3.spherical({ parent, limits: { swing: 1 }, motor: { target: Quat.identity, strength: 1 } })
  const body = B3.dynamic({ shape: S3.sphere(1), density: 3, joints: [hinge, ball, rope] })
  const bend = { target: .5, strength: 4 }, lean = { target: Quat.fromAxisAngle(Vec3.unitX, 1), strength: 3, stiffness: 2 }
  assert.deepEqual(B3.drive(body, bend), { ...body, joints: [{ ...hinge, motor: bend }, ball, rope] })
  const leant = B3.drive(body, lean, 1)
  assert.deepEqual(leant, { ...body, joints: [hinge, { ...ball, motor: lean }, rope] })
  assert.ok(Object.isFrozen(leant) && Object.isFrozen(leant.joints![1]))
  assert.deepEqual(B3.drive(body, { speed: 1, factor: 2 }).joints![0], { ...hinge, motor: { speed: 1, factor: 2 } })
  assert.deepEqual(body.joints, [hinge, ball, rope])
  const free = B3.dynamic({ shape: S3.sphere(1) })
  for (const joint of [3, -1, .5, NaN]) assert.throws(() => B3.drive(body, bend, joint), RangeError)
  assert.throws(() => B3.drive(free, bend), RangeError)
  assert.throws(() => B3.drive(body, bend, 2), /A rope joint takes no motor/)
  assert.throws(() => B3.drive(body, bend, 1))
  assert.throws(() => B3.drive(body, lean, 0))
  assert.throws(() => B3.drive(body, { ...bend, strength: -1 }))
  assert.throws(() => B3.drive(body, undefined as never))

  const flipper = Body.dynamic({ shape: Shape.circle(1), joints: [Joint.revolute({ parent }), Joint.fixed({ parent })] })
  assert.deepEqual(Body.drive(flipper, bend), { ...flipper, joints: [{ ...flipper.joints![0], motor: bend }, flipper.joints![1]] })
  assert.throws(() => Body.drive(flipper, bend, 1), /A fixed joint takes no motor/)
  assert.throws(() => Body.drive(flipper, bend, 2), RangeError)
  assert.throws(() => Body.drive(flipper, lean as never))
})

it.effect("revolute joints survive a body rebuild and rollback but never follow a recycled slot", () =>
  Effect.gen(function*() {
    const p = Physics2D.define({ substeps: 2 })
    const pin = Body.fixed({ shape: Shape.circle(0.1) })
    const Pinned = Scene.simulation({ name: "Constraints", model: Schema.Int, world: World.define(p) })
    const PinnedLogic = Pinned.logic({
      init({ world }) {
        const anchor = world.spawn(Body.prefab, Body.at(pin, { x: 0, y: 0 }))
        world.spawn(Body.prefab, Body.at(Body.dynamic({
          shape: Shape.circle(0.2), joints: [Joint.revolute({ parent: anchor, anchor: { x: -2, y: 0 } })]
        }), { x: 2, y: 0 }))
        return 0
      },
      step($) {
        if ($.tick === 10) {
          return $.write(world => {
            world.set(world.rows(all)[0]!.entity, Body.Config, Body.fixed({ shape: Shape.circle(0.2) }))
          })
        }
        if ($.tick === 60) return $.write(world => void world.despawn(world.rows(all)[0]!.entity))
        if ($.tick === 61) return $.write(world => void world.spawn(Body.prefab, Body.at(pin, { x: 7, y: 0 })))
        return $
      }
    })
    const live = yield* Story.simulate(PinnedLogic)
    live.tick(30)
    const copy = yield* Story.simulate(PinnedLogic)
    copy.restore(live.checkpoint())
    for (let i = 31; i <= 150; i++) {
      live.tick()
      copy.tick()
      assert.equal(copy.checkpoint(), live.checkpoint())
      if (i === 59) {
        const { x, y } = live.world(Pinned)!.rows(all)[1]!.pose
        assert.ok(Math.abs(Math.hypot(x, y) - 2) < 0.002)
      }
    }
    const [newPin, ball] = live.world(Pinned)!.rows(all)
    assert.equal(newPin!.entity.generation, 2)
    assert.ok(ball!.pose.y < -5)
  }).pipe(Effect.provide(Rapier2D.layer)))

it.effect("3D constraints, motor limits and contacts resume on a fresh solver", () => Effect.gen(function*() {
  // Each run has a solver of its own.
  const run = (saved?: string) => Effect.gen(function*() {
    const Rig = Scene.simulation({ name: "Constraints", model: Schema.Int, world: World.define(Physics3D.define()) })
    const RigLogic = Rig.logic({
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
    const story = yield* Story.simulate(RigLogic)
    if (saved) story.restore(saved)
    while (story.state.tick < 20) story.tick()
    const mid = story.checkpoint()
    while (story.state.tick < 100) story.tick()
    const rows = story.world(Rig)!.rows(poses)
    assert.ok(Math.abs(rows[1]!.pose.y + 1) < .002)
    assert.ok(Math.abs(rows[3]!.pose.x - 4) > .2 && Math.abs(rows[3]!.pose.x - 4) < .6)
    assert.ok(Math.abs(rows[5]!.pose.y + 1.5) < .01)
    for (const i of [7, 9, 11]) assert.ok(Math.abs(rows[i]!.pose.y + 1) < .05)
    return { mid, end: story.checkpoint() }
  }).pipe(Effect.provide(Rapier3D.layer))
  const { mid, end } = yield* run()
  assert.equal((yield* run(mid)).end, end)
}))

it.effect("kinematic motion detects floor and wall, ignores sensors and can filter an obstacle", () =>
  Effect.gen(function*() {
    const p = Physics2D.define()
    const Walk = Scene.simulation({ name: "Constraints", model: Schema.Int, world: World.define(p) })
    const WalkLogic = Walk.logic({
      init({ world }) {
        world.spawn(Body.prefab, Body.at(Body.kinematic({ shape: Shape.circle(.5) }), { x: 0, y: .51 }))
        world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.box(10, 1) }), { x: 0, y: -.5 }))
        world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.box(1, 3) }), { x: 2, y: 1 }))
        world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.box(.1, 3), sensor: true }), { x: 1, y: 1 }))
        return 0
      }
    })
    const story = yield* Story.simulate(WalkLogic)
    story.tick()
    const saved = story.checkpoint()
    const world = story.world(Walk)!
    const frame = world.resource(p.frame)
    const [hero, floor, wall] = world.rows(all).map(r => Entity.ref(r.entity))
    const result = Option.getOrThrow(frame.moveCharacter(hero!, { x: 3, y: -.1 }, { snap: .2 }))
    assert.ok(result.grounded)
    assert.ok(Math.abs(result.movement.x - .99) < .01)
    assert.ok(result.collisions.some(c => c.entity.index === wall!.index))
    const free = Option.getOrThrow(frame.moveCharacter(hero!, { x: 3, y: 0 }, { exclude: wall! }))
    assert.ok(Math.abs(free.movement.x - 3) < .001)
    assert.ok(Option.isNone(frame.moveCharacter({ ...hero!, generation: 7 }, { x: 1, y: 0 })))
    assert.throws(() => frame.moveCharacter(floor!, { x: 1, y: 0 }))
    assert.throws(() => frame.moveCharacter(hero!, { x: 1, y: 0 }, { snap: -1 }))
    const restored = yield* Story.simulate(WalkLogic)
    restored.restore(saved)
    assert.deepEqual(
      restored.world(Walk)!.resource(p.frame).moveCharacter(hero!, { x: 3, y: -.1 }, { snap: .2 }).pipe(Option.getOrThrow),
      result
    )
    assert.equal(story.checkpoint(), saved)
  }).pipe(Effect.provide(Rapier2D.layer)))

it.effect("3D character sweeps return world contacts without pushing obstacles or retaining controllers", () =>
  Effect.gen(function*() {
    const p = Physics3D.define({ gravity: Vec3.zero })
    const Sweep = Scene.simulation({ name: "Constraints", model: Schema.Int, world: World.define(p) })
    const SweepLogic = Sweep.logic({
      init({ world }) {
        world.spawn(B3.prefab, B3.at(B3.kinematic({ shape: S3.capsule(.5, .25) }), Vec3.zero))
        world.spawn(B3.prefab, B3.at(B3.dynamic({ shape: S3.box(3, 3, 1) }), { x: 0, y: 0, z: 2 }))
        return 0
      }
    })
    const live = yield* Story.simulate(SweepLogic)
    live.tick()
    const frame = live.world(Sweep)!.resource(p.frame)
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
    const restored = yield* Story.simulate(SweepLogic)
    restored.restore(checkpoint)
    restored.tick()
    assert.equal(restored.checkpoint(), live.checkpoint())
    assert.equal(live.world(Sweep)!.rows(poses)[1]!.pose.z, 2)
  }).pipe(Effect.provide(Rapier3D.layer)))

type Flat = World.Writer<(typeof Body.parts)[keyof typeof Body.parts], Physics2D.FrameResource>
type Space = World.Writer<(typeof B3.parts)[keyof typeof B3.parts], Physics3D.FrameResource>
type Change<W> = (world: W, tick: number) => void
const at = <T extends { readonly entity: Entity.Entity }>(rows: readonly T[], index: number) => rows.find(r => r.entity.index === index)!

/** A 2D world of these bodies, which `change` edits at the end of each tick. */
const flat = (options: Physics2D.Options, items: readonly ReturnType<typeof Body.at>[], change: Change<Flat> = () => {}) => {
  const physics = Physics2D.define(options)
  const Rig = Scene.simulation({ name: "Rig", world: World.define(physics) })
  const logic = Rig.logic({
    init({ world }) {
      for (const item of items) world.spawn(Body.prefab, item)
      return {}
    },
    step: $ => $.write(world => void change(world, $.tick))
  })
  return Effect.map(Story.simulate(logic), story => ({
    story,
    body: (index: number) => at(story.world(Rig)!.rows(all), index),
    contacts: () => story.world(Rig)!.resource(physics.frame).contacts
  }))
}

/** The same in 3D. */
const space = (options: Physics3D.Options, items: readonly ReturnType<typeof B3.at>[], change: Change<Space> = () => {}) => {
  const physics = Physics3D.define(options)
  const Rig = Scene.simulation({ name: "Rig", world: World.define(physics) })
  const logic = Rig.logic({
    init({ world }) {
      for (const item of items) world.spawn(B3.prefab, item)
      return {}
    },
    step: $ => $.write(world => void change(world, $.tick))
  })
  return Effect.map(Story.simulate(logic), story => ({
    story, logic,
    rows: () => story.world(Rig)!.rows(poses),
    body: (index: number) => at(story.world(Rig)!.rows(poses), index),
    contacts: () => story.world(Rig)!.resource(physics.frame).contacts
  }))
}
const set2 = (world: Flat, index: number, edit: (body: Body.Definition) => Body.Definition) => {
  const { entity, body } = at(world.rows(all), index)
  return world.set(entity, Body.Config, edit(body))
}
const set3 = (world: Space, index: number, edit: (body: B3.Definition) => B3.Definition) => {
  const { entity, body } = at(world.rows(poses), index)
  return world.set(entity, B3.Config, edit(body))
}
/** The native handles of the joints of every body, as a save holds them. */
const native = (story: Story.Story): readonly (readonly (readonly number[])[])[] =>
  JSON.parse(story.checkpoint()).nodes[0].world.resources[0].links.map((link: { joints?: number[][] }) => link.joints ?? [])

const hook2 = Body.at(Body.fixed({ shape: Shape.circle(.05) }), { x: 0, y: 0 })
const hook3 = B3.at(B3.fixed({ shape: S3.sphere(.05) }), Vec3.zero)
/** The N m that hold up an arm of 2 kg, a metre long, that lies along X from the hook. A slider needs twice as many N. */
const enough = 9.81
const arm2 = (motor?: Joint.Motor, limits?: readonly [number, number]) => Body.at(Body.dynamic({
  shape: Shape.box(1, .1), density: 20, canSleep: false,
  joints: [Joint.revolute({ parent, anchor: { x: -.5, y: 0 }, ...(motor && { motor }), ...(limits && { limits }) })]
}), { x: .5, y: 0 })
const limb3 = (joint: J3.Definition) => B3.at(B3.dynamic({
  shape: S3.box(1, .1, .1), density: 200, canSleep: false, joints: [joint]
}), { x: .5, y: 0, z: 0 })
const shoulder = { parent, anchor: { x: -.5, y: 0, z: 0 } }
const hinge3 = (motor?: Joint.Motor, limits?: readonly [number, number]) =>
  limb3(J3.revolute({ ...shoulder, axis: Vec3.unitZ, ...(motor && { motor }), ...(limits && { limits }) }))
const ball3 = (motor?: J3.Muscle) => limb3(J3.spherical({ ...shoulder, axis: Vec3.unitX, ...(motor && { motor }) }))
const rail2 = (motor?: Joint.Motor, limits?: readonly [number, number]) => Body.at(Body.dynamic({
  shape: Shape.box(1, .1), density: 20, canSleep: false,
  joints: [Joint.prismatic({ parent, axis: { x: 0, y: 1 }, ...(motor && { motor }), ...(limits && { limits }) })]
}), { x: 0, y: 0 })
const rail3 = (motor?: Joint.Motor, limits?: readonly [number, number]) => B3.at(B3.dynamic({
  shape: S3.box(1, .1, .1), density: 200, canSleep: false,
  joints: [J3.prismatic({ parent, axis: { x: 0, y: 2, z: 0 }, ...(motor && { motor }), ...(limits && { limits }) })]
}), Vec3.zero)
const angle3 = (pose: B3.Pose) => 2 * Math.atan2(pose.qz, pose.qw)
const near = (a: number, b: number, tolerance: number, what = "") =>
  assert.ok(Math.abs(a - b) <= tolerance, `${what} ${a} is not within ${tolerance} of ${b}`)
/** How far two turns are apart, in radians. */
const apart = (a: Quat.Quat, b: Quat.Quat) => {
  const { x, y, z, w } = Quat.multiply(Quat.inverse(a), b)
  return 2 * Math.atan2(Math.hypot(x, y, z), Math.abs(w))
}

it.effect("a changed motor or limit and a joint more or less keep a body and its contacts", () => Effect.gen(function*() {
  // The box rests on the floor, and every joint leaves it there.
  const hinge = Joint.revolute({ parent, parentAnchor: { x: 0, y: -1 }, anchor: { x: 0, y: 0 }, motor: { speed: 0, factor: 1 } })
  const rope = Joint.rope({ parent, length: 3 })
  const joints: Record<number, readonly Joint.Definition[]> = {
    10: [{ ...hinge, motor: { speed: 0, factor: 5 } }], 15: [{ ...hinge, motor: { target: 0, strength: 5 } }],
    20: [{ ...hinge, limits: [-1, 1] }], 25: [{ ...hinge, limits: [-1, 1] }, rope], 30: [rope], 35: [], 40: [hinge]
  }
  const top = Body.at(Body.fixed({ shape: Shape.circle(.1) }), { x: 0, y: 1.5 })
  const plane = yield* flat({}, [
    top, Body.at(Body.fixed({ shape: Shape.box(5, 1) }), { x: 0, y: -.5 }),
    Body.at(Body.dynamic({ shape: Shape.box(1, 1), joints: [hinge] }), { x: 0, y: .5 })
  ], (world, tick) => {
    const next = joints[tick]
    if (next) set2(world, 2, ({ joints: _, ...body }) => next.length ? { ...body, joints: next } : body)
  })
  const ball = J3.spherical({ parent, parentAnchor: { x: 0, y: -1, z: 0 } }), cord = J3.rope({ parent, length: 3 })
  const joints3: Record<number, readonly J3.Definition[]> = {
    10: [{ ...ball, motor: { target: Quat.identity, strength: 5 } }], 15: [{ ...ball, motor: { target: Quat.identity, strength: 9 } }],
    20: [{ ...ball, limits: { swing: 1 } }], 25: [{ ...ball, limits: { swing: 1 } }, cord], 30: [cord], 35: [], 40: [ball]
  }
  const room = yield* space({}, [
    B3.at(B3.fixed({ shape: S3.sphere(.1) }), { x: 0, y: 1.5, z: 0 }),
    B3.at(B3.fixed({ shape: S3.box(5, 1, 5) }), { x: 0, y: -.5, z: 0 }),
    B3.at(B3.dynamic({ shape: S3.box(1, 1, 1), joints: [ball] }), { x: 0, y: .5, z: 0 })
  ], (world, tick) => {
    const next = joints3[tick]
    if (next) set3(world, 2, ({ joints: _, ...body }) => next.length ? { ...body, joints: next } : body)
  })
  const counts: number[][] = []
  for (const { story, contacts } of [plane, room]) {
    const phases: string[] = [], count: number[] = []
    for (let tick = 1; tick <= 45; tick++) {
      story.tick()
      phases.push(...contacts().filter(c => c.a.index === 1 && c.b.index === 2).map(c => c.phase))
      if (tick % 5 !== 1) continue
      count.push(native(story).flat(2).length)
      // Loading a save fails when the solver has other joints than the bodies.
      story.restore(story.checkpoint())
    }
    assert.deepEqual([phases[0], ...new Set(phases.slice(1))], ["begin", "stay"])
    assert.ok(phases.length >= 44)
    counts.push(count)
  }
  // A muscle of a ball joint is a native joint of its own.
  assert.deepEqual(counts, [[1, 1, 1, 1, 1, 2, 1, 0, 1], [1, 1, 2, 2, 1, 2, 1, 0, 1]])
}).pipe(Effect.provide(Rapier2D.layer), Effect.provide(Rapier3D.layer)))

it.effect("a body falls asleep while its muscle stays the same and wakes when it changes", () => Effect.gen(function*() {
  // Turning this slowly counts as rest: a body stops within three seconds, unless something wakes it all the time.
  const spin = .05, weak = 1e-4, strong = { target: .4, strength: 50 }
  const strength = (changes: boolean, tick: number) => weak * (changes && tick % 2 ? 2 : 1)
  const room = (changes: boolean) => space({ gravity: Vec3.zero }, [
    hook3,
    B3.at(B3.dynamic({
      shape: S3.box(1, .1, .1), density: 200,
      joints: [J3.spherical({ ...shoulder, motor: { target: Quat.identity, strength: weak } })]
    }), { x: .5, y: 0, z: 0, vy: spin / 2, angular: { x: 0, y: 0, z: spin } })
  ], (world, tick) => set3(world, 1, body => B3.drive(body, tick < 200
    ? { target: Quat.identity, strength: strength(changes, tick) }
    : { ...strong, target: Quat.fromAxisAngle(Vec3.unitZ, strong.target) })))
  const plane = (changes: boolean) => flat({ gravity: { x: 0, y: 0 } }, [
    hook2,
    Body.at(Body.dynamic({
      shape: Shape.box(1, .1), density: 20,
      joints: [Joint.revolute({ parent, anchor: { x: -.5, y: 0 }, motor: { target: 0, strength: weak } })]
    }), { x: .5, y: 0, vy: spin / 2, angular: spin })
  ], (world, tick) => set2(world, 1, body =>
    Body.drive(body, tick < 200 ? { target: 0, strength: strength(changes, tick) } : strong)))
  for (const changes of [false, true]) {
    const a = yield* room(changes), b = yield* plane(changes)
    for (const { story } of [a, b]) story.tick(199)
    const speeds = [a.body(1).velocity.angularZ, b.body(1).velocity.angular]
    if (changes) for (const speed of speeds) near(speed, spin, .002)
    else assert.deepEqual(speeds, [0, 0])
    for (const { story } of [a, b]) story.tick(100)
    near(angle3(a.body(1).pose), .4, .01)
    near(b.body(1).pose.angle, .4, .01)
  }
}).pipe(Effect.provide(Rapier2D.layer), Effect.provide(Rapier3D.layer)))

/** Turns that look random and are the same on every run. */
const turns = (seed: number) => {
  let state = seed
  const next = () => (state = state * 16807 % 2147483647) / 1073741823.5 - 1
  return () => Quat.make(next(), next(), next(), next())
}
const across = (axis: Vec3.Vec3) => {
  const one = Vec3.normalize(Vec3.cross(axis, Math.abs(axis.x) < .7 ? Vec3.unitX : Vec3.unitY))
  return [one, Vec3.cross(axis, one)] as const
}
type Ball = Extract<J3.Definition, { readonly kind: "spherical" }>
/**
 * One ball joint after the other, each on a hook of its own that is turned some way. Every body starts at rest in its
 * joint. `turn` tells how body `i` is turned from rest about its own axes, `load` pushes it by a torque about them.
 */
const sockets = (joints: readonly Omit<Ball, "kind" | "parent">[], load: (i: number, tick: number) => Vec3.Vec3 = () => Vec3.zero,
  motor?: (i: number, tick: number) => J3.Muscle | undefined) => Effect.gen(function*() {
  const some = turns(7)
  const rests = joints.map(({ rotation = Quat.identity }) => {
    const hook = some()
    return { hook, rest: Quat.multiply(hook, rotation) }
  })
  const rig = yield* space({ gravity: Vec3.zero, substeps: 2 }, joints.flatMap((joint, i) => [
    B3.at(B3.fixed({ shape: S3.sphere(.05) }), { x: i * 3, y: 0, z: 0, rotation: rests[i]!.hook }),
    B3.at(B3.dynamic({
      shape: S3.box(.5, .6, .7), density: 10, canSleep: false,
      joints: [J3.spherical({ ...joint, parent: { index: 2 * i, generation: 1 } })]
    }), { x: i * 3, y: 0, z: 0, rotation: rests[i]!.rest })
  ]), (world, tick) => world.rows(poses).filter(row => row.body.joints).forEach(({ entity, pose, body }, i) => {
    world.set(entity, B3.Impulse, B3.motion(Vec3.zero, Vec3.scale(Quat.rotate(B3.rotation(pose), load(i, tick)), 1 / 60)))
    const muscle = motor?.(i, tick)
    if (muscle) world.set(entity, B3.Config, B3.drive(body, muscle))
  }))
  return {
    ...rig,
    turn: (i: number) => Quat.multiply(Quat.inverse(rests[i]!.rest), B3.rotation(rig.body(2 * i + 1).pose)),
    spin: (i: number) => {
      const { angularX, angularY, angularZ } = rig.body(2 * i + 1).velocity
      return Math.hypot(angularX, angularY, angularZ)
    }
  }
})
const about = (q: Quat.Quat, axis: Vec3.Vec3) => 2 * Math.atan2(Vec3.dot(q, axis) * Math.sign(q.w), Math.abs(q.w))
const tilt = (q: Quat.Quat, axis: Vec3.Vec3) => Math.acos(Scalar.clamp(Vec3.dot(axis, Quat.rotate(q, axis)), -1, 1))
/** The shortest turn from one direction to another. */
const between = (from: Vec3.Vec3, to: Vec3.Vec3) => {
  const { x, y, z } = Vec3.cross(from, to), w = 1 + Vec3.dot(from, to)
  return w < 1e-6 ? Quat.fromAxisAngle(Vec3.unitZ, Math.PI) : Quat.make(x, y, z, w)
}
/** How far a limb gets between the two axes across it. */
const corner = (swing: number) => 2 * Math.atan(Math.SQRT2 * Math.tan(swing / 2))
const axes = [Vec3.unitY, Vec3.unitX, Vec3.scale(Vec3.unitX, -1), Vec3.normalize(Vec3.make(1, -2, 3))]

it.effect("swing and twist stop a ball joint where the limits say, about any axis and from any rest", () => Effect.gen(function*() {
  const some = turns(3), swing = .5, twist = [-.3, .7] as const
  const joints = axes.map((axis, i) => ({ axis: Vec3.scale(axis, 1 + i), rotation: i ? some() : Quat.identity, limits: { swing, twist } }))
  for (const sign of [1, -1]) {
    const rig = yield* sockets(joints, i => Vec3.scale(axes[i]!, 3 * sign))
    rig.story.tick(240)
    for (const [i, axis] of axes.entries()) near(about(rig.turn(i), axis), twist[sign > 0 ? 1 : 0], .01, `twist ${i}`)
  }
  for (let way = 0; way < 6; way++) {
    const rig = yield* sockets(joints, i => {
      const [u, v] = across(axes[i]!)
      return Vec3.add(Vec3.scale(u, 3 * Scalar.cos(way)), Vec3.scale(v, 3 * Scalar.sin(way)))
    })
    rig.story.tick(240)
    for (const [i, axis] of axes.entries()) {
      const reach = tilt(rig.turn(i), axis)
      assert.ok(reach > swing - .01 && reach < corner(swing) + .01, `swing ${i} pushed ${way} rad round: ${reach}`)
    }
  }
  // With one of the two left out the other still counts, and the one left out is free.
  const [free, held] = [yield* sockets([{ limits: { swing } }, { limits: { twist } }], () => Vec3.make(0, .1, 0)),
    yield* sockets([{ limits: { swing } }, { limits: { twist } }], () => Vec3.make(.1, 0, 0))]
  let [widest, furthest] = [0, 0]
  for (let i = 0; i < 180; i++) {
    free.story.tick()
    held.story.tick()
    widest = Math.max(widest, Math.abs(about(free.turn(0), Vec3.unitY)))
    furthest = Math.max(furthest, tilt(held.turn(1), Vec3.unitY))
  }
  assert.ok(widest > 2 && furthest > 2)
  near(about(free.turn(1), Vec3.unitY), twist[1], .01)
  near(tilt(held.turn(0), Vec3.unitY), swing, .2)
}).pipe(Effect.provide(Rapier3D.layer)))

it.effect("the limits of a ball joint carry a limb that hangs in them", () => Effect.gen(function*() {
  const swing = .5
  // The limbs point along X at rest, whatever their own axis is, and hang down past each side of the square.
  const limbs = Array.from({ length: 16 }, (_, i) => {
    const axis = axes[i % axes.length]!, z = i * 2
    const rotation = Quat.multiply(Quat.fromAxisAngle(Vec3.unitX, i * .4), between(axis, Vec3.unitX))
    const joint = J3.spherical({
      parent: { index: 2 * i, generation: 1 }, axis, rotation, anchor: Vec3.scale(axis, -.5), limits: { swing, twist: [-.2, .2] }
    })
    return [
      B3.at(B3.fixed({ shape: S3.sphere(.05) }), { x: 0, y: 0, z }),
      B3.at(B3.dynamic({ shape: S3.box(.3, .3, .3), density: 74, canSleep: false, joints: [joint] }), { x: .5, y: 0, z, rotation })
    ]
  })
  const rig = yield* space({ substeps: 4 }, limbs.flat())
  rig.story.tick(300)
  for (const i of limbs.keys()) {
    const { pose: { x, y, z }, velocity } = rig.body(2 * i + 1)
    near(Math.hypot(x, y, z - i * 2), .5, .002)
    const sunk = Math.atan2(-y, Math.hypot(x, z - i * 2))
    assert.ok(sunk > .4 && sunk < corner(swing) + .02, `limb ${i} hangs at ${sunk}`)
    near(Math.hypot(velocity.x, velocity.y, velocity.z), 0, .05)
  }
}).pipe(Effect.provide(Rapier3D.layer)))

it.effect("a muscle in a ball joint reaches poses all over the sphere and rests there", () => Effect.gen(function*() {
  const some = turns(11), joints = Array.from({ length: 24 }, (_, i) => ({ axis: axes[i % axes.length]!, rotation: some() }))
  // The second half of the poses starts from the first, not from rest.
  const goals = joints.map(() => [some(), some()] as const)
  const goal = (i: number, tick: number) => goals[i]![tick <= 240 ? 0 : 1]
  const rig = yield* sockets(joints, undefined, (i, tick) => ({ target: goal(i, tick), strength: 40 }))
  for (const tick of [240, 480]) {
    rig.story.tick(tick - rig.story.state.tick)
    for (const i of joints.keys()) {
      near(apart(rig.turn(i), goal(i, tick)), 0, .005, `pose ${i} at tick ${tick}`)
      near(rig.spin(i), 0, .001, `spin ${i} at tick ${tick}`)
    }
  }
}).pipe(Effect.provide(Rapier3D.layer)))

it.effect("a muscle in a ball joint that aims past the limits rests on them", () => Effect.gen(function*() {
  const some = turns(5), swing = .6, twist = [-.4, .8] as const
  const joints = Array.from({ length: 24 }, (_, i) => ({ axis: axes[i % axes.length]!, rotation: some(), limits: { swing, twist } }))
  // The one after the first eight is exactly half a turn.
  const goals = joints.map((_, i) => i < 8 ? Quat.fromAxisAngle(joints[i]!.axis, i % 2 ? 2 : -2) : i === 8 ? Quat.make(0, 0, 1, 0) : some())
  const rig = yield* sockets(joints, undefined, i => ({ target: goals[i]!, strength: 200 }))
  rig.story.tick(240)
  const rest = joints.map((_, i) => rig.turn(i))
  rig.story.tick(240)
  for (const [i, { axis }] of joints.entries()) {
    const now = rig.turn(i), turn = about(now, axis)
    near(apart(now, rest[i]!), 0, .001, `drift ${i}`)
    near(rig.spin(i), 0, .001, `spin ${i}`)
    assert.ok(turn > twist[0] - .01 && turn < twist[1] + .01, `twist ${i}: ${turn}`)
    for (const side of across(axis)) assert.ok(Math.abs(about(now, side)) < corner(swing) + .01, `swing ${i}`)
    if (i < 8) near(turn, twist[i % 2 ? 1 : 0], .01, `twist ${i}`)
  }
}).pipe(Effect.provide(Rapier3D.layer)))

it.effect("strength is the largest torque or force of a muscle, and 0 leaves the joint limp", () => Effect.gen(function*() {
  const options = { substeps: 4 }
  // Stiff enough to give all it has when it is 0.02 off.
  const rigs = (strength: number) => {
    const turn = { target: 0, strength, stiffness: strength * 50 }
    const lift = { target: 0, strength: strength * 2, stiffness: strength * 100 }
    return Effect.all([
      flat(options, [hook2, arm2(turn)]), space(options, [hook3, hinge3(turn)]),
      space(options, [hook3, ball3({ ...turn, target: Quat.identity })]),
      flat(options, [hook2, rail2(lift)]), space(options, [hook3, rail3(lift)])
    ])
  }
  const sunk = (rig: { readonly body: (index: number) => { readonly pose: { readonly y: number } } }) => -rig.body(1).pose.y
  for (const [factor, held] of [[.95, false], [1.05, true]] as const) {
    for (const [i, rig] of (yield* rigs(enough * factor)).entries()) {
      let y = 0
      for (let tick = 0; tick < 180; tick++) {
        rig.story.tick()
        y = Math.max(y, sunk(rig))
      }
      assert.ok(held ? sunk(rig) < .025 : y > .15, `muscle ${i} at ${factor} sinks by ${y} and rests at ${sunk(rig)}`)
    }
  }
  const limp = yield* rigs(0)
  const none = yield* Effect.all([flat(options, [hook2, arm2()]), space(options, [hook3, hinge3()]),
    space(options, [hook3, ball3()]), flat(options, [hook2, rail2()]), space(options, [hook3, rail3()])])
  for (const [i, rig] of limp.entries()) {
    rig.story.tick(20)
    none[i]!.story.tick(20)
    assert.deepEqual(rig.body(1).pose, none[i]!.body(1).pose)
    assert.ok(sunk(rig) > .3)
  }
}).pipe(Effect.provide(Rapier2D.layer), Effect.provide(Rapier3D.layer)))

it.effect("stiffness and damping of a muscle can be set, and neither of them is no brake", () => Effect.gen(function*() {
  const flex = (motor: Partial<J3.Muscle> & { readonly strength: number }) => Effect.gen(function*() {
    const plane = yield* flat({ substeps: 4 }, [hook2, arm2({ ...motor, target: 0 })])
    const room = yield* space({ substeps: 4 }, [hook3, ball3({ ...motor, target: Quat.identity })])
    for (const { story } of [plane, room]) story.tick(300)
    return [plane.body(1).pose.angle, angle3(room.body(1).pose)]
  })
  // It gives by the torque over the stiffness: about 9.81 / 98.1, and less for the lever that gets shorter.
  for (const angle of yield* flex({ strength: 1000, stiffness: 98.1, damping: 10 })) near(angle, -.1, .002)
  for (const angle of yield* flex({ strength: 100 })) near(angle, -enough / 500, .002)
  const [loose, limp] = [yield* flex({ strength: 1000, stiffness: 0, damping: 0 }), yield* flex({ strength: 0 })]
  for (const i of [0, 1]) near(loose[i]!, limp[i]!, .01)
}).pipe(Effect.provide(Rapier2D.layer), Effect.provide(Rapier3D.layer)))

it.effect("the target of a hinge may be any number of turns, and one past the limits rests on them", () => Effect.gen(function*() {
  const cases: readonly [target: number, angle: number, limits?: readonly [number, number]][] = [
    [1, 1], [3 * Math.PI - .4, Math.PI - .4], [-4 * Math.PI + 1, 1], [5, 5 - 2 * Math.PI], [100 * Math.PI + 2, 2],
    [2, .5, [-1, .5]], [-3, -1, [-1, .5]], [2 * Math.PI + .2, .2, [-1, .5]], [-2 * Math.PI + 2.4, 2.4, [0, 2.5]]
  ]
  for (const [target, angle, limits] of cases) {
    const motor = { target, strength: 40 }
    const plane = yield* flat({ gravity: { x: 0, y: 0 } }, [hook2, arm2(motor, limits)])
    const room = yield* space({ gravity: Vec3.zero }, [hook3, hinge3(motor, limits)])
    for (const { story } of [plane, room]) story.tick(180)
    for (const now of [plane.body(1).pose.angle, angle3(room.body(1).pose)]) {
      near(Scalar.angleDelta(angle, now), 0, .01, `target ${target}`)
    }
    near(plane.body(1).velocity.angular, 0, .001)
    near(room.body(1).velocity.angularZ, 0, .001)
  }
  // Limits that begin beyond half a turn, from a body that starts between them.
  const start = 3.4, limits = [2.8, 4] as const
  for (const [target, angle] of [[3.8, 3.8], [3, 3], [5, 4], [3.8 - 2 * Math.PI, 3.8]] as const) {
    const motor = { target, strength: 40 }
    const at2 = { x: Math.cos(start) / 2, y: Math.sin(start) / 2 }
    const plane = yield* flat({ gravity: { x: 0, y: 0 } }, [hook2, Body.at(arm2(motor, limits).body, { ...at2, angle: start })])
    const room = yield* space({ gravity: Vec3.zero }, [hook3,
      B3.at(hinge3(motor, limits).body, { ...at2, z: 0, rotation: Quat.fromAxisAngle(Vec3.unitZ, start) })])
    for (const { story } of [plane, room]) story.tick(180)
    for (const now of [plane.body(1).pose.angle, angle3(room.body(1).pose)]) {
      near(Scalar.angleDelta(angle, now), 0, .01, `target ${target}`)
    }
  }
}).pipe(Effect.provide(Rapier2D.layer), Effect.provide(Rapier3D.layer)))

it.effect("the limits of a hinge stop it, also when it gets them during the game", () => Effect.gen(function*() {
  const limits = [-.5, 1] as const
  const late2 = (world: Flat, tick: number) => {
    if (tick === 5) set2(world, 1, ({ joints, ...body }) => ({ ...body, joints: [{ ...joints![0]!, limits } as Joint.Definition] }))
  }
  const late3 = (world: Space, tick: number) => {
    if (tick === 5) set3(world, 1, ({ joints, ...body }) => ({ ...body, joints: [{ ...joints![0]!, limits } as J3.Definition] }))
  }
  const planes = [yield* flat({ substeps: 4 }, [hook2, arm2(undefined, limits)]), yield* flat({ substeps: 4 }, [hook2, arm2()], late2)]
  const rooms = [yield* space({ substeps: 4 }, [hook3, hinge3(undefined, limits)]), yield* space({ substeps: 4 }, [hook3, hinge3()], late3)]
  for (const { story } of [...planes, ...rooms]) story.tick(120)
  for (const { body } of planes) near(body(1).pose.angle, -.5, .01)
  for (const { body } of rooms) near(angle3(body(1).pose), -.5, .01)
}).pipe(Effect.provide(Rapier2D.layer), Effect.provide(Rapier3D.layer)))

it.effect("two joined bodies touch only when their joint allows contacts, with a muscle as well", () => Effect.gen(function*() {
  // The arm starts inside the hook.
  for (const motor of [undefined, { target: Quat.identity, strength: 5 }]) for (const contacts of [false, true]) {
    const joint = J3.spherical({ ...shoulder, contacts, ...(motor && { motor }) })
    const room = yield* space({ gravity: Vec3.zero }, [hook3, limb3(joint)])
    room.story.tick(3)
    assert.equal(room.contacts().length, Number(contacts))
  }
}).pipe(Effect.provide(Rapier3D.layer)))

it.effect("a muscle moves a slider to its target and never past the limits, however strong it is", () => Effect.gen(function*() {
  for (const [target, y, limits, strength = 4000] of [
    [1.5, 1.5], [-7, -7], [2, .5, [-1, .5]], [-2, -1, [-1, .5]], [1.5, 1.5, undefined, 3.4e38]
  ] as const) {
    const motor = { target, strength }
    const plane = yield* flat({}, [hook2, rail2(motor, limits)]), room = yield* space({}, [hook3, rail3(motor, limits)])
    for (const { story, body } of [plane, room]) {
      let furthest = 0
      for (let tick = 0; tick < 300; tick++) {
        story.tick()
        furthest = Math.max(furthest, Math.abs(body(1).pose.y))
      }
      near(body(1).pose.y, y, .01)
      near(body(1).velocity.y, 0, .001)
      assert.ok(furthest < Math.abs(y) + .01, `${target} got to ${furthest}`)
    }
  }
}).pipe(Effect.provide(Rapier2D.layer), Effect.provide(Rapier3D.layer)))

it.effect("a motor that is replaced or dropped leaves nothing behind", () => Effect.gen(function*() {
  // Whatever came before had nothing to do, so the bodies must move as if it had never been there.
  const speed = { speed: 3, factor: 20 }, muscle = { target: 1, strength: 30, stiffness: 70, damping: 3 }
  const idle = [{ speed: 0, factor: 50 }, { target: 0, strength: 500 }], flex = Quat.fromAxisAngle(Vec3.make(1, 2, 3), 1)
  const still = { gravity: { x: 0, y: 0 } }, float = { gravity: Vec3.zero }
  const without = <B extends { readonly joints?: readonly object[] }>({ joints, ...body }: B) =>
    ({ ...body, joints: joints!.map(joint => Object.fromEntries(Object.entries(joint).filter(([key]) => key !== "motor"))) }) as unknown as B
  const push2 = { x: 0, y: 1, angular: .5 }, push3 = B3.motion(Vec3.make(.3, 1, .5), Vec3.make(.1, .2, .3))
  const plane = (start: Joint.Motor | undefined, then: Joint.Motor | undefined, make: typeof arm2) => flat(still, [hook2, make(start)], (world, tick) => {
    if (tick === 10) set2(world, 1, body => then ? Body.drive(body, then) : without(body))
    if (tick === 20) world.set(at(world.rows(all), 1).entity, Body.Impulse, push2)
  })
  const room = (start: J3.Motor | undefined, then: J3.Motor | undefined, make: (motor?: never) => ReturnType<typeof hinge3>) =>
    space(float, [hook3, make(start as never)], (world, tick) => {
      if (tick === 10) set3(world, 1, body => then ? B3.drive(body, then) : without(body))
      if (tick === 20) world.set(at(world.rows(poses), 1).entity, B3.Impulse, push3)
    })
  const pairs = [
    ...[speed, muscle, undefined].flatMap(then => idle.flatMap(start => [
      ...[arm2, rail2].map(make => [plane(start, then, make), plane(undefined, then, make)] as const),
      ...[hinge3, rail3].map(make => [room(start, then, make), room(undefined, then, make)] as const)
    ])),
    ...[{ target: flex, strength: 20 }, undefined].map(then =>
      [room({ target: Quat.identity, strength: 500 }, then, ball3), room(undefined, then, ball3)] as const)
  ]
  for (const [i, pair] of pairs.entries()) {
    const [changed, fresh] = yield* Effect.all(pair as [typeof pair[0], typeof pair[1]])
    for (const { story } of [changed, fresh]) story.tick(60)
    const a = changed.body(1), b = fresh.body(1)
    for (const [key, value] of Object.entries(b.pose)) near((a.pose as Record<string, number>)[key]!, value, 1e-4, `pair ${i} ${key}`)
    assert.deepEqual(native(changed.story), native(fresh.story))
    assert.ok(Math.hypot(b.pose.x - .5, b.pose.y) > .05)
  }
}).pipe(Effect.provide(Rapier2D.layer), Effect.provide(Rapier3D.layer)))

it.effect("a joint holds as soon as its parent is there, when the parent is replaced, and never follows the next one in its slot", () =>
  Effect.gen(function*() {
    // Body 0 waits for a hook in slot 1. It is there from tick 10, becomes another body at 40 and goes at 60.
    const later = { index: 1, generation: 1 }, spot = { x: -.5, y: 0 }
    const wait2 = Body.at({
      ...arm2().body, joints: [Joint.revolute({ parent: later, anchor: spot, motor: { target: 0, strength: 60 } })]
    }, { x: .5, y: 0 })
    const wait3 = B3.at({
      ...hinge3().body, joints: [J3.spherical({
        parent: later, anchor: { ...spot, z: 0 }, limits: { swing: 1 }, motor: { target: Quat.identity, strength: 60 }
      })]
    }, { x: .5, y: 0, z: 0 })
    const plane = yield* flat({ substeps: 2 }, [wait2], (world, tick) => {
      if (tick === 10) world.spawn(Body.prefab, hook2)
      if (tick === 40) set2(world, 1, body => ({ ...body, shape: Shape.circle(.1) }))
      if (tick === 60) world.despawn(at(world.rows(all), 1).entity)
      if (tick === 61) world.spawn(Body.prefab, hook2)
    })
    const room = yield* space({ substeps: 2 }, [wait3], (world, tick) => {
      if (tick === 10) world.spawn(B3.prefab, hook3)
      if (tick === 40) set3(world, 1, body => ({ ...body, shape: S3.sphere(.1) }))
      if (tick === 60) world.despawn(at(world.rows(poses), 1).entity)
      if (tick === 61) world.spawn(B3.prefab, hook3)
    })
    for (const { story, body } of [plane, room]) {
      const seen: Record<number, readonly [y: number, joints: number]> = {}
      for (let tick = 1; tick <= 120; tick++) {
        story.tick()
        // A save checks that the native joints are the ones of these bodies.
        story.restore(story.checkpoint())
        seen[tick] = [body(0).pose.y, native(story)[0]!.flat().length]
      }
      const joints = story === plane.story ? 1 : 2
      assert.deepEqual([10, 11, 40, 41, 60, 61, 62, 120].map(tick => seen[tick]![1]), [0, joints, joints, joints, joints, 0, 0, 0])
      assert.ok(seen[10]![0] < -.05)
      for (const tick of [40, 60]) near(seen[tick]![0], 0, .1, `tick ${tick}`)
      assert.ok(seen[120]![0] < -4)
    }
  }).pipe(Effect.provide(Rapier2D.layer), Effect.provide(Rapier3D.layer)))

/** Each tick of a while changes some motor, limit or joint of these three limbs, on a hook that turns. */
const busy = (index: number) => {
  const hook = { index, generation: 1 }
  const limbs = [
    J3.spherical({ ...shoulder, parent: hook, axis: Vec3.unitX, limits: { swing: .8, twist: [-.4, .4] }, motor: { target: Quat.identity, strength: 30 } }),
    J3.revolute({ ...shoulder, parent: hook, axis: Vec3.unitZ, motor: { speed: 1, factor: 3 } }),
    J3.prismatic({ parent: hook, axis: { x: -0, y: 1, z: 0 }, limits: [-0, 1], motor: { target: -0, strength: 90 } })
  ] as const
  const edits: Record<number, (body: B3.Definition) => B3.Definition> = {
    7: body => ({ ...body, joints: [body.joints![0]!, { ...limbs[1], motor: { target: -1, strength: 40 } }] }),
    19: body => ({ ...body, joints: [{ ...limbs[0], limits: { swing: .3 } }, body.joints![1]!] }),
    26: body => B3.drive(body, { speed: -2, factor: 4 }, 1),
    33: body => ({ ...body, joints: [J3.spherical({ ...shoulder, parent: hook, axis: Vec3.unitX })] }),
    41: body => ({ ...body, joints: [limbs[2], limbs[0]] }),
    52: body => ({ ...body, joints: [limbs[0]] })
  }
  return {
    items: [
      B3.at(B3.kinematic({ shape: S3.sphere(.05) }), { ...Vec3.zero, angular: { x: 0, y: 1, z: 0 } }),
      B3.at(B3.dynamic({ shape: S3.box(1, .1, .1), density: 200, joints: [limbs[0]] }), { x: .5, y: 0, z: 0 }),
      B3.at(B3.fixed({ shape: S3.box(5, 1, 5) }), { x: 0, y: -1, z: 0 })
    ],
    change: (world: Space, tick: number) => {
      const edit = edits[tick % 60]
      if (edit) set3(world, index + 1, edit)
      if (tick % 60 > 52) {
        set3(world, index + 1, body => B3.drive(body, { target: Quat.fromAxisAngle(Vec3.unitZ, tick % 60 / 60), strength: 30 }))
      }
    }
  }
}

it.effect("a save in the middle of changing joints goes on byte for byte, in 3D and in 2D", () => Effect.gen(function*() {
  const { items, change } = busy(0)
  const room = () => space({ substeps: 2 }, items, change)
  const joint = Joint.revolute({ parent, anchor: { x: -.5, y: 0 }, limits: [-0, 1], motor: { target: -0, strength: 20 } })
  const plane = () => flat({ substeps: 2 }, [
    hook2, Body.at({ ...arm2().body, joints: [joint] }, { x: .5, y: 0 }), Body.at(Body.fixed({ shape: Shape.box(5, 1) }), { x: 0, y: -1 })
  ], (world, tick) => {
    // Another hook, so that the joints are made again. A save writes the -0 of their limits as 0.
    if (tick % 30 === 12) set2(world, 0, body => ({ ...body, shape: Shape.circle(.05 + tick / 1000) }))
    set2(world, 1, body => tick % 30 === 8 ? { ...body, joints: [joint, Joint.rope({ parent, length: 1 })] }
      : tick % 30 === 15 ? Body.drive(body, { speed: -0, factor: 3 }) : tick % 30 === 22 ? { ...body, joints: [{ ...joint, limits: [-.5, .5] }] }
      : tick % 30 > 24 ? Body.drive(body, { target: tick % 30 / 30, strength: 20 }) : body)
  })
  for (const make of [room, plane] as const) {
    const live = yield* make(), saves: string[] = []
    for (let tick = 1; tick <= 70; tick++) {
      live.story.tick()
      saves[tick] = live.story.checkpoint()
    }
    for (let from = 1; from < 62; from += 3) {
      const { story } = yield* make()
      story.restore(saves[from]!)
      for (let tick = from + 1; tick <= Math.min(from + 20, 70); tick++) {
        story.tick()
        assert.equal(story.checkpoint(), saves[tick], `saved at ${from}, now ${tick}`)
      }
    }
  }
}).pipe(Effect.provide(Rapier2D.layer), Effect.provide(Rapier3D.layer)))

it.effect("a save whose joint handles are not the joints of its bodies is refused", () => Effect.gen(function*() {
  const { story } = yield* space({}, [hook3, ball3({ target: Quat.identity, strength: 5 }), hinge3()])
  story.tick()
  const save = story.checkpoint(), json = JSON.parse(save), info = json.nodes[0].world.resources[0]
  const [hook, arm, door] = info.links, { joints: [ball] } = arm, { joints: [hinge] } = door
  assert.deepEqual([ball.length, hinge.length], [2, 1])
  /** Load a save with these handles, and with the checksum they would have. */
  const load = (first: unknown, second: unknown) => {
    info.links = [hook, { ...arm, joints: first }, { ...door, joints: second }]
    let hash = 0x811c9dc5
    for (const byte of Buffer.from(info.bytes, "base64")) hash = Math.imul(hash ^ byte, 0x01000193)
    for (const c of JSON.stringify({ links: info.links, contacts: info.contacts })) hash = Math.imul(hash ^ c.charCodeAt(0), 0x01000193)
    info.checksum = hash >>> 0
    story.restore(JSON.stringify(json))
  }
  load([ball], [hinge])
  assert.equal(story.checkpoint(), save)
  for (const [first, second] of [
    [undefined, [hinge]], [[], [hinge]], [[[]], [hinge]], [[[ball[0]]], [hinge]], [[hinge], [ball]], [[[ball[0], ball[0]]], [hinge]],
    [[[...ball, 99]], [hinge]], [[ball], [[...hinge, ball[1]]]], [[ball, hinge], [hinge]]
  ]) {
    assert.throws(() => load(first, second), error => error instanceof Session.InvalidCheckpoint && /Rapier joint/.test(String(error.cause)))
  }
}).pipe(Effect.provide(Rapier3D.layer)))

/** An arm that two players bend. One button drives its muscle, the other also narrows a limit. */
const Arm = Input.actions("Arm", { Bend: Input.button([Input.key("KeyB")]), Clamp: Input.button([Input.key("KeyC")]) })
const Bend = Scene.simulation({
  name: "Bend", world: World.define(Physics3D.define({ substeps: 2 })), input: Arm, model: Schema.Struct({ angle: Schema.Finite })
})
const flex = (angle: number) => (body: B3.Definition) =>
  B3.drive(body, { target: Quat.fromAxisAngle(Vec3.make(1, 0, 2), angle), strength: 40 })
const BendLogic = Bend.logic({
  init({ world }) {
    for (const item of busy(0).items) world.spawn(B3.prefab, item)
    return { angle: 0 }
  },
  on: {
    Bend: $ => $.write(world => set3(world, 1, flex($.model.angle + .4))).evolve({ angle: n => n + .4 }),
    Clamp: $ => $.write(world => set3(world, 1, body => {
      const joint = body.joints![0]!
      return joint.kind === "spherical" ? flex(-.6)({ ...body, joints: [{ ...joint, limits: { swing: .2 } }] }) : body
    }))
  }
})
const red = Player.Id.make("red"), blue = Player.Id.make("blue")

it.effect("a rollback over changed muscles and limits ends in the same solver", () => Effect.gen(function*() {
  const open = Session.run(Session.online(BendLogic, { room: "bend", seats: 2 }), { role: "client", authority: blue, maxPrediction: 40 })
  const empty: Input.Frame = { actions: {}, groups: [], messages: [] }
  const sent = yield* Effect.forEach([[3, Arm.Bend], [9, Arm.Clamp], [15, Arm.Bend]] as const, ([tick, button]) => Effect.gen(function*() {
    const source = yield* open
    source.press(red, button)
    return [tick, JSON.parse(JSON.stringify(source.outgoing(red, empty))) as Input.Frame] as const
  }))
  const frame = (tick: number) => new Map<number, Input.Frame>(sent).get(tick) ?? empty
  const clean = yield* open, slow = yield* open, length = 30
  for (let tick = 1; tick <= length; tick++) {
    clean.line.enroll(tick, [red, blue])
    clean.line.submit(tick, blue, empty)
    clean.line.submit(tick, red, frame(tick))
    clean.line.advance()
    yield* clean.confirm(tick)
    slow.line.enroll(tick, [red, blue])
    slow.line.submit(tick, blue, empty)
    slow.line.advance()
  }
  const predicted = slow.checkpoint()
  for (let tick = 1; tick <= length; tick++) slow.line.submit(tick, red, frame(tick))
  yield* slow.confirm(length)
  assert.ok(slow.progress().rollbacks > 0)
  assert.notEqual(predicted, slow.checkpoint())
  assert.equal(slow.checkpoint(), clean.checkpoint())
}).pipe(Effect.provide(Rapier3D.layer)))

/** A match in this world that a player joins after `late` ticks. It fails as soon as the two disagree on a digest. */
const joinLate = (logic: Effect.Success<ReturnType<typeof space>>["logic"], late: number) => Effect.gen(function*() {
  const match = { match: "rig", signature: "rig/1", checkpointInterval: 5 }
  const host = yield* SessionHost.host(Session.online(logic, { room: "rig", seats: 1 }), match)
  for (let i = 0; i < late; i++) yield* host.advance({})
  const [here, there] = yield* Transport.pair({ capacity: 4096 })
  yield* host.serve("0", there)
  const guest = yield* SessionHost.join(logic, here, { ...match, player: "0" })
  for (let i = 0; i < 60; i++) {
    yield* guest.tick()
    const { tick } = host.session.confirmed
    for (let wait = 0; wait < 50 && host.session.confirmed.tick === tick; wait++) {
      yield* Effect.sleep("1 millis")
      yield* host.advance()
    }
    yield* guest.settle
  }
  assert.ok(guest.session.confirmed.tick > late + 40)
}).pipe(Effect.scoped)

it.live("a player who joins late stays in step with changing joints", () => Effect.gen(function*() {
  const { items, change } = busy(0)
  const { logic } = yield* space({ substeps: 2 }, items, change)
  for (const late of [30, 58]) yield* joinLate(logic, late)
}).pipe(Effect.provide(Rapier3D.layer)))

/** Ten capsules, 1.8 m tall and about 60 kg, with the feet at `feet`. The torso is body 1. Every joint has limits and a muscle. */
const figure = (feet: Vec3.Vec3) => {
  const bend = (angle: number) => Quat.fromAxisAngle(Vec3.unitX, angle)
  const part = (length: number, radius: number, x: number, y: number, joint?: J3.Definition) => B3.at(B3.dynamic({
    shape: S3.capsule(length, radius), density: 1000, friction: .6, ...(joint && { joints: [joint] })
  }), Vec3.add(feet, Vec3.make(x, y, 0)))
  const ball = (x: number, y: number, top: number, swing: number, angle: number, strength: number) => J3.spherical({
    parent: { index: 1, generation: 1 }, parentAnchor: Vec3.make(x, y, 0), anchor: Vec3.make(0, top, 0),
    limits: { swing, twist: [-.5, .5] }, motor: { target: bend(angle), strength }
  })
  const hinge = (index: number, limits: readonly [number, number], target: number, strength: number) => J3.revolute({
    parent: { index, generation: 1 }, parentAnchor: Vec3.make(0, -.2, 0), anchor: Vec3.make(0, .2, 0),
    axis: Vec3.unitX, limits, motor: { target, strength }
  })
  return [
    part(.3, .14, 0, 1.2), part(.03, .1, 0, 1.63, ball(0, .3, -.13, .7, 0, 45)),
    ...[-1, 1].flatMap((side, i) => [
      part(.3, .045, .22 * side, 1.2, ball(.22 * side, .2, .2, 1.5, -1, 85)),
      part(.3, .04, .22 * side, .8, hinge(3 + 4 * i, [-2.4, 0], -1, 55)),
      part(.3, .07, .1 * side, .75, ball(.1 * side, -.25, .2, 1, -.8, 280)),
      part(.3, .05, .1 * side, .35, hinge(5 + 4 * i, [0, 2.4], 1.2, 180))
    ])
  ]
}

it.live("a ragdoll with muscles falls on a hill in one piece, in step with its saves and a player who joins late", () =>
  Effect.gen(function*() {
    const height = (x: number, z: number) => Scalar.sin(x / 2) + .3 * z
    const hill = S3.heightfield({ width: 16, depth: 16, columns: 16, rows: 16, height })
    const { story, logic, rows, contacts } = yield* space({ substeps: 4 }, [
      B3.at(B3.fixed({ shape: hill, friction: .6 }), Vec3.zero), ...figure(Vec3.make(0, 1, 0))
    ], (world, tick) => {
      // One arm waves, and its elbow gets stiff on the way.
      set3(world, 3, body => B3.drive(body, { target: Quat.fromAxisAngle(Vec3.unitX, Scalar.sin(tick / 10) / 2 - 1), strength: 85 }))
      if (tick === 45) set3(world, 4, body => ({ ...body, joints: [{ ...body.joints![0]!, limits: [-1, -1] } as J3.Definition] }))
    })
    const place = ({ pose }: { readonly pose: B3.Pose }, anchor: Vec3.Vec3) => Vec3.add(pose, Quat.rotate(B3.rotation(pose), anchor))
    const saves: Record<number, string> = {}, down = new Set<number>()
    for (let tick = 1; tick <= 110; tick++) {
      story.tick()
      if (tick % 10 === 0) saves[tick] = story.checkpoint()
      for (const { a, b } of contacts()) if (a.index === 0) down.add(b.index)
      const parts = new Map(rows().map(row => [row.entity.index, row]))
      for (const [index, part] of parts) for (const { parent, anchor, parentAnchor } of part.body.joints ?? []) {
        const gap = Vec3.distance(place(part, anchor!), place(parts.get(parent.index)!, parentAnchor!))
        assert.ok(gap < .03, `tick ${tick}: the joint of body ${index} is ${gap} m apart`)
      }
    }
    assert.ok(down.size > 5)
    const parts = rows().slice(1)
    for (const { entity, pose, body: { joints: [joint] = [] } } of parts) {
      const y = pose.y - height(pose.x, pose.z)
      assert.ok(y > .03 && y < 1, `body ${entity.index} is ${y} m above the hill`)
      if (joint?.kind !== "spherical" && joint?.kind !== "revolute") continue
      // The muscles still hold the pose.
      const { target } = joint.motor as { readonly target: number | Quat.Quat }
      const turn = Quat.multiply(Quat.inverse(B3.rotation(parts[joint.parent.index - 1]!.pose)), B3.rotation(pose))
      const off = apart(typeof target === "number" ? Quat.fromAxisAngle(Vec3.unitX, target) : target, turn)
      assert.ok(off < .2, `the muscle of body ${entity.index} is ${off} rad off`)
    }
    for (const from of [20, 70]) {
      const restored = yield* Story.simulate(logic)
      restored.restore(saves[from]!)
      for (const then of [10, 20]) {
        restored.tick(10)
        assert.equal(restored.checkpoint(), saves[from + then], `saved at ${from}, ${then} ticks later`)
      }
    }
    yield* joinLate(logic, 40)
  }).pipe(Effect.provide(Rapier3D.layer)))
