import { strict as assert } from "node:assert"
import { test } from "node:test"
import { Effect, Option, Schema } from "effect"
import { Game, Input, Scene, Tick } from "arcadekit"
import { Entity, Phase, Query, System, World } from "arcadekit/ecs"
import { Quat, Vec3 } from "arcadekit/math"
import { Multiplayer } from "arcadekit/multiplayer"
import { Body, Groups, Physics3D, Rapier3D, Shape } from "arcadekit/physics3d"
import { count, dominoes, Push, Restart, settings, tiles } from "../examples/dominoes.ts"

const zero = { gravity: Vec3.zero }
const inspect = Query.make({ read: Body.parts })
const spec = { name: "Studio", clock: Tick.fixed(60), model: Schema.Struct({}) }
const close = (a: number, b: number, tolerance = 0.0001) => assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`)

function arena(physics: Physics3D.Integration, ...items: ReturnType<typeof Body.at>[]) {
  return Scene.define({ ...spec, world: World.define(physics) }).logic({
    init({ world }) {
      for (const item of items) world.spawn(Body.prefab, item)
      return {}
    }
  })
}

test("a 3D sensor lets a sphere through, the floor supports it and events match the frame", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const physics = yield* Rapier3D.make({ substeps: 2, events: true })
    const scene = Scene.define({
      ...spec, world: World.define(physics), events: [Physics3D.Contact],
      model: Schema.Struct({ hits: Schema.Int })
    }).logic({
      init({ world }) {
        const floor = Body.fixed({ shape: Shape.box(5, 1, 5) })
        const gate = Body.fixed({ shape: Shape.cylinder(0.2, 1), sensor: true })
        const ball = Body.dynamic({ shape: Shape.sphere(0.25), ccd: true })
        world.spawn(Body.prefab, Body.at(floor, Vec3.make(0, -0.5, 0)))
        world.spawn(Body.prefab, Body.at(gate, Vec3.make(0, 2.5, 0)))
        world.spawn(Body.prefab, Body.at(ball, Vec3.make(0, 5, 0.3)))
        return { hits: 0 }
      },
      evolve: { Contact: (m, e) => ({ hits: m.hits + Number(e.phase === "begin") }) }
    })
    let state = scene.initial({})
    const trace: string[] = []
    for (let i = 1; i <= 90; i++) {
      const next = scene.step(state)
      state = next.state
      const frame = state.world.resource(physics.frame)
      assert.deepEqual(next.events, frame.contacts)
      for (const e of frame.contacts) {
        if (e.phase !== "stay") trace.push([e.a.index, e.b.index, e.phase].join("/"))
        if (e.sensor) assert.deepEqual(frame.manifolds(e.a, e.b), [])
      }
      if (i === 42) {
        assert.equal(frame.contacts[0]!.phase, "stay")
        const clone = yield* scene.restore(scene.checkpoint(state))
        assert.equal(scene.checkpoint(scene.step(clone).state), scene.checkpoint(scene.step(state).state))
      }
    }
    assert.deepEqual(trace, ["1/2/begin", "1/2/end", "0/2/begin"])
    assert.equal(state.model.hits, 2)
    close(state.world.rows(inspect)[2]!.pose.y, 0.25, 0.01)
    const frame = state.world.resource(physics.frame)
    const { a, b } = frame.contacts[0]!
    const m = frame.manifolds(a, b)[0]!
    close(m.normal.y, 1)
    close(frame.manifolds(b, a)[0]!.normal.y, -1)
    close(m.points[0]!.y, 0, 0.01)
    close(m.points[0]!.z, 0.3)
    assert.ok(m.impulse > 0 && Object.isFrozen(m.points[0]))
    assert.deepEqual(frame.manifolds(a, { ...b, generation: 2 }), [])
    const restored = yield* scene.restore(scene.checkpoint(state))
    assert.deepEqual(restored.world.resource(physics.frame).manifolds(a, b), [m])
  }))))

test("3D rays, shape casts, rotated overlaps and points use the requested snapshot and filter", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const physics = yield* Rapier3D.make(zero)
    const solid = Body.fixed({ shape: Shape.box(2, 2, 2), groups: Groups.make(1) })
    const sensor = Body.fixed({ shape: Shape.sphere(0.5), sensor: true, groups: Groups.make(2) })
    const scene = arena(physics,
      Body.at(solid, Vec3.make(0, 0, 4)), Body.at(sensor, Vec3.make(0, 0, 1)),
      Body.at(Body.kinematic({ shape: Shape.capsule(1, 0.2) }), { x: 0, y: 5, z: 0, vz: 60 })
    )
    const start = scene.initial({})
    assert.deepEqual(start.world.resource(physics.frame).point(Vec3.unitZ), [])
    const state = scene.step(start).state
    const frame = state.world.resource(physics.frame)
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
    const later = scene.step(state).state
    assert.deepEqual(later.world.resource(physics.frame).point(spot), [])
    const expected = [Entity.ref(state.world.rows(inspect)[2]!.entity)]
    assert.deepEqual(frame.point(spot), expected)
    const copy = yield* scene.restore(scene.checkpoint(state))
    assert.deepEqual(copy.world.resource(physics.frame).point(spot), expected)
    assert.equal(scene.checkpoint(scene.step(copy).state), scene.checkpoint(later))
    assert.throws(() => frame.raycast(Vec3.zero, Vec3.zero, 1), /direction/)
    assert.throws(() => frame.castShape(rod, Vec3.zero, forward, -1), /distance/)
    assert.throws(() => frame.point(Vec3.zero, { groups: -1 }), /groups/)
    assert.throws(() => frame.point({ x: 1, y: 2, z: NaN }), /coordinate/)
  }))))

test("compound parts keep their local offsets, rotations and a single ECS identity after restore", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const physics = yield* Rapier3D.make(zero)
    const shape = Shape.compound([
      { shape: Shape.box(3, 0.25, 0.25), position: Vec3.make(2, 0, 0), rotation: Quat.fromAxisAngle(Vec3.unitZ, Math.PI / 2) },
      { shape: Shape.cone(2, 1), position: Vec3.make(-2, 0, 0) }
    ])
    const scene = arena(physics, Body.at(Body.fixed({ shape }), {
      ...Vec3.zero, rotation: Quat.fromAxisAngle(Vec3.unitY, Math.PI / 2)
    }))
    const state = scene.step(scene.initial({})).state
    const expected = [Entity.ref(state.world.rows(inspect)[0]!.entity)]
    const restored = yield* scene.restore(scene.checkpoint(state))
    for (const s of [state, restored]) {
      const frame = s.world.resource(physics.frame)
      assert.deepEqual(frame.point(Vec3.make(0, 1, -2)), expected)
      assert.deepEqual(frame.point(Vec3.make(0, 0, 2)), expected)
      assert.deepEqual(frame.point(Vec3.zero), [])
      assert.deepEqual(frame.overlap(Shape.box(6, 6, 6), Vec3.zero), expected)
      assert.deepEqual(frame.overlap(shape, { ...Vec3.zero, rotation: Quat.fromAxisAngle(Vec3.unitY, Math.PI / 2) }), expected)
    }
    assert.equal(scene.checkpoint(scene.step(state).state), scene.checkpoint(scene.step(restored).state))
  }))))

test("collision masks are mutual and a fast kinematic sensor crossing retains both substeps", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const physics = yield* Rapier3D.make({ ...zero, substeps: 8 })
    const gate = Body.fixed({ shape: Shape.box(5, 5, 0.4), sensor: true, groups: Groups.make(1, 2) })
    const pass = (member: number, filter: number) => Body.at(Body.kinematic({
      shape: Shape.sphere(0.25), groups: Groups.make(member, filter)
    }), { x: 0, y: 0, z: -2, vz: 240 })
    const scene = arena(physics, Body.at(gate, Vec3.zero), pass(2, 1), pass(4, 1), pass(2, 4))
    const next = scene.step(scene.initial({}))
    assert.deepEqual(next.events, [])
    const contacts = next.state.world.resource(physics.frame).contacts
    assert.deepEqual(contacts.map(c => [c.a.index, c.b.index, c.phase]), [[0, 1, "begin"], [0, 1, "end"]])
    assert.ok(contacts[0]!.substep < contacts[1]!.substep)
    assert.deepEqual(scene.step(next.state).state.world.resource(physics.frame).contacts, [])
  }))))

test("direct edits, angular velocity and linear and torque impulses cross the physics phase exactly once", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const physics = yield* Rapier3D.make(zero)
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
    const scene = Scene.define({ ...spec, world }).logic({
      init({ world }) {
        world.spawn(Body.prefab, Body.at(Body.dynamic({ shape: Shape.box(1, 1, 1) }), Vec3.zero))
        return {}
      }
    })
    const first = scene.step(scene.initial({})).state
    const row = first.world.rows(inspect)[0]!
    close(row.velocity.z, 3)
    close(row.velocity.angularY, 3)
    close(row.pose.z, 0.05)
    assert.ok(row.pose.qy > 0)
    assert.deepEqual(row.impulse, Body.motion())
    const second = scene.step(first).state
    close(second.world.rows(inspect)[0]!.velocity.angularY, 3)
    close(second.world.rows(inspect)[0]!.pose.z, 0.1)
    const third = scene.step(second).state.world.rows(inspect)[0]!
    close(third.pose.z, 5)
    close(Quat.rotate(Body.rotation(third.pose), Vec3.unitX).y, 1)
  }))))

test("3D body changes and recycled entity slots end old contacts before starting new ones", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const physics = yield* Rapier3D.make(zero)
    const ball = Body.at(Body.dynamic({ shape: Shape.sphere(0.3) }), Vec3.zero)
    const seen: [number, string, number][] = []
    const read = System.define("Read", { phase: Phase.contacts, read: { frame: physics.frame } })
      .make(({ resources, tick }) => {
        for (const e of resources.frame.contacts) seen.push([tick, e.phase, e.b.generation])
      })
    const world = World.define({ ...physics, systems: [read, ...physics.systems] })
    const scene = Scene.define({ ...spec, world }).logic({
      init({ world }) {
        world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.box(3, 3, 3), sensor: true }), Vec3.zero))
        world.spawn(Body.prefab, ball)
        return {}
      },
      step({ tick, model, world }) {
        if (tick === 1) world.despawn(world.rows(inspect)[1]!.entity)
        if (tick === 2) world.spawn(Body.prefab, ball)
        if (tick === 3) world.set(world.rows(inspect)[1]!.entity, Body.Config, Body.dynamic({ shape: Shape.box(1, 1, 1) }))
        return model
      }
    })
    let state = scene.initial({})
    for (let i = 0; i < 5; i++) {
      state = scene.step(state).state
      state = yield* scene.restore(scene.checkpoint(state))
    }
    assert.deepEqual(seen, [[1, "begin", 1], [2, "end", 1], [3, "begin", 2], [4, "end", 2], [4, "begin", 2], [5, "stay", 2]])
  }))))

test("bad rotations, illegal impulses and a later system failure leave the original solver usable", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const physics = yield* Rapier3D.make()
    const input = { spin: Input.button(), broken: Input.button(), fail: Input.button() }
    const edit = System.define("Edit", {
      phase: Phase.intent, input, query: Query.make({ write: { p: Body.Pose, i: Body.Impulse } })
    }).make(({ input, rows }) => {
      rows.forEach(({ p, i }) => {
        if (input.spin) i.angularZ = 1
        if (input.broken) p.qw = 0
      })
    })
    const fail = System.define("Fail", { phase: Phase.cleanup, input }).make(({ input }) => {
      if (input.fail) throw new Error("After physics")
    })
    const world = World.define({ ...physics, systems: [edit, ...physics.systems, fail] })
    const scene = Scene.define({ ...spec, world, input }).logic({
      init({ world }) {
        world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.sphere(0.5) }), Vec3.zero))
        world.spawn(Body.prefab, Body.at(Body.dynamic({ shape: Shape.box(1, 1, 1) }), Vec3.make(0, 3, 0)))
        return {}
      }
    })
    const state = scene.step(scene.initial({})).state
    const before = scene.checkpoint(state)
    const after = scene.checkpoint(scene.step(state).state)
    for (const input of [{ spin: true }, { broken: true }, { fail: true }]) {
      assert.throws(() => scene.step(state, { input }), /Only dynamic|nonzero quaternion|After physics/)
      assert.equal(scene.checkpoint(state), before)
      assert.equal(scene.checkpoint(scene.step(state).state), after)
    }
  }))))

test("corrupt, foreign and incompatible 3D snapshots are rejected and closed engines free native state", async () => {
  const ball = Body.at(Body.dynamic({ shape: Shape.sphere(0.5) }), { ...Vec3.zero, angular: Vec3.unitY })
  const { frame, state, scene, save } = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const engine = yield* Rapier3D.make()
    const scene = arena(engine, ball)
    const state = scene.step(scene.initial({})).state
    const frame = state.world.resource(engine.frame)
    const save = scene.checkpoint(state)
    const json = JSON.parse(save)
    const info = json.world.resources[0]
    for (const patch of [{ version: "rapier2d/0.21.0/1" }, { bytes: "invalid" }, { checksum: 0 }, { links: [] }]) {
      json.world.resources[0] = { ...info, ...patch }
      assert.ok((yield* Effect.flip(scene.restore(JSON.stringify(json)))) instanceof Scene.InvalidCheckpoint)
    }
    const other = yield* Rapier3D.make(zero)
    assert.ok((yield* Effect.flip(arena(other, ball).restore(save))) instanceof Scene.InvalidCheckpoint)
    const small = yield* Rapier3D.make({ lengthUnit: 0.05 })
    assert.ok((yield* Effect.flip(arena(small, ball).restore(save))) instanceof Scene.InvalidCheckpoint)
    assert.throws(() => World.define(other).initial(w => w.setResource(other.frame, frame)))
    return { frame, state, scene, save }
  })))
  assert.throws(() => frame.point(Vec3.zero), /scope has closed/)
  assert.throws(() => scene.step(state), /scope has closed/)
  assert.equal(scene.checkpoint(state), save)
})

test("invalid 3D shapes, body options, engine settings and undeclared events fail early", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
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
    const engine = yield* Rapier3D.make({ events: true })
    assert.throws(() => arena(engine), /Undeclared event Contact/)
  }))))

test("a late push rewinds the 3D host and client to the same solver, poses and contact history", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { scene } = yield* dominoes
    const rules = Multiplayer.define(Game.fromScene(scene), {
      players: ["red", "blue"], input: { push: Input.button() }, predict: () => ({}), hashInterval: 1,
      batch: ({ players }) => ({ actions: players.red.input.push ? [new Push()] : [] })
    })
    const host = yield* Multiplayer.host(rules, {}, { match: "domino", seed: 41, maxPrediction: 40 })
    const snapshot = yield* host.snapshot
    const red = yield* Multiplayer.client(rules, "red", snapshot, { maxPrediction: 40 })
    const blue = yield* Multiplayer.client(rules, "blue", snapshot, { maxPrediction: 40 })
    const { packet } = yield* red.step({ input: { push: true } })
    let reference = scene.initial({}, { seed: 41 })
    for (let i = 0; i < 36; i++) {
      reference = scene.step(reference, { actions: i === 0 ? [new Push()] : [] }).state
      yield* host.step()
      yield* blue.step()
    }
    assert.ok(reference.model.impacts > 0)
    assert.equal(yield* host.read(s => s.predicted.model.impacts), 0)
    assert.deepEqual((yield* host.receive("red", packet)).rollback, { from: 1, through: 36 })
    for (let i = 0; i < 36; i++) yield* blue.receive(yield* host.confirm())
    const expected = scene.checkpoint(reference)
    assert.ok((yield* host.checkpoint) === expected)
    assert.ok((yield* blue.checkpoint) === expected)
  })).pipe(Effect.provide(Rapier3D.layer(settings)))))

test("the full domino chain finishes from a mid-turn checkpoint on a fresh engine and resets", async () => {
  const run = (saved?: string) => Effect.runPromise(Effect.gen(function*() {
    const { scene } = yield* dominoes
    let state = saved ? yield* scene.restore(saved) : scene.step(scene.initial({}), { actions: [new Push()] }).state
    if (!saved) assert.equal(state.model.impacts, 0, "standing tiles should be outside the contact prediction distance")
    // The first bend starts after the opening row of 15 tiles.
    while (state.tick < 120 && state.model.fallen < 18) state = scene.step(state).state
    assert.ok(state.model.fallen >= 18 && state.model.fallen < 21)
    const turn = scene.checkpoint(state)
    while (state.tick < 4 * scene.spec.clock.hz && state.model.fallen < count) state = scene.step(state).state
    assert.equal(state.model.fallen, count)
    assert.ok(state.model.impacts >= count - 1)
    const reset = scene.step(state, { actions: [new Restart()] }).state
    assert.deepEqual(reset.model, { running: false, elapsed: 0, fallen: 0, impacts: 0 })
    for (const { pose } of reset.world.rows(tiles)) close(pose.y, 0.025)
    return { turn, finish: scene.checkpoint(state) }
  }).pipe(Effect.provide(Rapier3D.layer(settings))))
  const live = await run()
  const restored = await run(live.turn)
  assert.ok(restored.turn === live.turn)
  assert.ok(restored.finish === live.finish)
})
