import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import { Input, Player, Scene, Session } from "arcadekit"
import { Entity, Phase, Query, System, World } from "arcadekit/ecs"
import { Quat, Vec3 } from "arcadekit/math"
import { Body, Groups, Physics3D, Shape } from "arcadekit/physics/3d"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { Story } from "arcadekit/testing"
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
    assert.equal(info.solver, "rapier3d/0.21.0/1")
    for (const patch of [{ solver: "rapier2d/0.21.0/1" }, { bytes: "invalid" }, { checksum: 0 }, { links: [] }]) {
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
