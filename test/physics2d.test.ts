import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Story } from "arcadekit/testing"
import { Effect, Option, Schema } from "effect"
import { Session, Input, Scene, Tick } from "arcadekit"
import { Entity, Phase, Query, System, World } from "arcadekit/ecs"
import { Body, Groups, Physics2D, Shape } from "arcadekit/physics/2d"
import { Physics3D } from "arcadekit/physics/3d"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { landing, settings } from "./legacy-landing.ts"
import { drop, Pad } from "../examples/landing/landing-canvas.ts"
import { pausedLanding } from "./paused-landing.ts"
import { Continue, PauseRun } from "./legacy-relay.ts"

const inspect = Query.make({ read: Body.parts })
const zero = { gravity: { x: 0, y: 0 } }
const plain = { clock: Tick.fixed(60), name: "Physics", model: Schema.Struct({}) }

function arena(physics: Physics2D.Integration, ...bodies: ReturnType<typeof Body.at>[]) {
  return Scene.define({ ...plain, world: World.define(physics) }).logic({
    init({ world }) {
      for (const b of bodies) world.spawn(Body.prefab, b)
      return {}
    }
  })
}

it.effect("a sensor admits the ball, a solid stops it and mid-contact restore preserves each tick", () =>
  Effect.gen(function*() {
    const { scene, physics } = yield* landing
    let live = scene.initial({})
    assert.throws(() => Scene.define({
      ...plain, world: World.define(physics), messages: [Physics3D.Contact]
    }).logic({ init: () => ({}), update: { Contact: $ => $.model } }), /Missing engine producer/)
    const forged = new Physics2D.Contact({
      phase: "begin", sensor: false, substep: 0,
      a: { index: 0, generation: 1 }, b: { index: 1, generation: 1 }
    })
    assert.equal((yield* Effect.flip(scene.decodeMessage(forged)))._tag, "InvalidMessage")
    // @ts-expect-error the solver is the sole producer of contacts
    assert.throws(() => scene.step(live, { messages: [forged] }), /Invalid message/)
    const report: [number, boolean, string][] = []
    for (let i = 0; i < 42; i++) {
      const next = scene.step(live)
      live = next.state
      for (const e of live.world.resource(physics.frame).contacts) if (e.phase !== "stay") report.push([live.tick, e.sensor, e.phase])
    }
    const checkpoint = scene.checkpoint(live)
    assert.equal(live.world.resource(physics.frame).contacts[0]!.phase, "stay")
    const gate = live.world.resource(physics.frame)
    assert.deepEqual(gate.manifolds(gate.contacts[0]!.a, gate.contacts[0]!.b), [])
    let clone = yield* scene.restore(checkpoint)
    assert.equal(scene.checkpoint(clone), checkpoint)
    for (let i = 43; i <= 90; i++) {
      const next = scene.step(live)
      const restored = scene.step(clone)
      live = next.state
      clone = restored.state
      assert.deepEqual(restored.events, next.events)
      assert.equal(scene.checkpoint(clone), scene.checkpoint(live))
      assert.deepEqual(live.world.resource(physics.frame).contacts, clone.world.resource(physics.frame).contacts)
      assert.deepEqual(next.events.map(e => e._tag), live.tick === 60 ? ["Landed"] : [])
      for (const e of live.world.resource(physics.frame).contacts) {
        assert.equal(e.a.index < e.b.index, true)
        if (e.phase !== "stay") report.push([live.tick, e.sensor, e.phase])
      }
    }
    assert.deepEqual(report, [[41, true, "begin"], [47, true, "end"], [60, false, "begin"]])
    assert.deepEqual(live.model, { crossed: true, landed: true })
    assert.ok(Math.abs(live.world.rows(inspect)[2]!.pose.y - 0.25) < 0.01)
    const frame = live.world.resource(physics.frame)
    const { a, b } = frame.contacts[0]!
    const [contact] = frame.manifolds(a, b)
    assert.equal(contact!.normal.y, 1)
    assert.equal(frame.manifolds(b, a)[0]!.normal.y, -1)
    assert.ok(Math.abs(contact!.points[0]!.y) < 0.01)
    assert.ok(contact!.impulse > 0)
    assert.ok(Object.isFrozen(contact!.points[0]))
    assert.deepEqual(frame.manifolds(a, { ...b, generation: 99 }), [])
    const restored = yield* scene.restore(scene.checkpoint(live))
    assert.deepEqual(restored.world.resource(physics.frame).manifolds(a, b), [contact])
  }).pipe(Effect.provide(Rapier2D.layer(settings))))

it.effect("a sleeping Rapier world resumes mid-contact on a new engine with the same future solver bytes", () => Effect.gen(function*() {
  const play = (saved?: string) => Effect.scoped(Effect.gen(function*() {
    const game = yield* pausedLanding
    const match = saved ? yield* Session.restore(game, saved) : yield* Session.open(game, {})
    if (!saved) {
      for (let i = 0; i < 41; i++) yield* match.step()
      yield* match.send(game, new PauseRun())
      yield* match.step()
    }
    const paused = yield* match.checkpoint
    yield* match.send(game, new Continue())
    yield* match.step()
    for (let i = 42; i < 65; i++) yield* match.step()
    assert.deepEqual(yield* match.read(s => s.current.state.model), { crossed: true, landed: true })
    return { paused, final: yield* match.checkpoint }
  })).pipe(Effect.provide(Rapier2D.layer(settings)))
  const live = yield* play()
  assert.deepEqual(yield* play(live.paused), live)
}))

it.effect("queries normalize directions, apply filters, expose portable refs and keep older frames readable", () =>
  Effect.gen(function*() {
    const physics = yield* Rapier2D.make(zero)
    const scene = arena(physics,
      Body.at(Body.fixed({ shape: Shape.box(2, 2), groups: Groups.make(1) }), { x: 3, y: 0 }),
      Body.at(Body.fixed({ shape: Shape.circle(0.5), sensor: true, groups: Groups.make(2) }), { x: 1, y: 0 }),
      Body.at(Body.kinematic({ shape: Shape.capsule(1, 0.25) }), { x: 0, y: 5, vx: 60 })
    )
    const state = scene.step(scene.initial({})).state
    const frame = state.world.resource(physics.frame)
    const origin = { x: 0, y: 0 }
    const east = { x: 20, y: 0 }
    const front = Option.getOrThrow(frame.raycast(origin, east, 10))
    assert.equal(front.entity.index, 1)
    assert.equal(front.point.x, 0.5)
    assert.equal(front.distance, 0.5)
    assert.equal(front.normal.x, -1)
    assert.ok(front.sensor)
    const solid = Option.getOrThrow(frame.raycast(origin, east, 10, { sensors: "exclude" }))
    assert.equal(solid.distance, 2)
    assert.ok(Object.isFrozen(solid.point))
    assert.deepEqual(Option.getOrThrow(frame.raycast(origin, east, 10, { exclude: front.entity })), solid)
    assert.deepEqual(Option.getOrThrow(frame.raycast(origin, east, 10, { groups: Groups.make(1, 1) })), solid)
    assert.ok(Option.isNone(frame.raycast(origin, east, 0.25)))
    const cast = Option.getOrThrow(frame.castShape(Shape.circle(0.5), origin, east, 4, { sensors: "exclude" }))
    assert.equal(cast.entity.index, 0)
    assert.ok(Math.abs(cast.distance - 1.5) < 0.001)
    assert.ok(Math.abs(cast.point.x - 2) < 0.001)
    assert.deepEqual(frame.overlap(Shape.box(8, 1), origin), [solid.entity, front.entity])
    assert.deepEqual(frame.overlap(Shape.circle(5), origin, { sensors: "only" }), [front.entity])
    assert.equal(Option.getOrThrow(state.world.resolve(solid.entity)), state.world.rows(inspect)[0]!.entity)
    const atOne = { x: 1, y: 5 }
    const next = scene.step(state).state
    assert.deepEqual(next.world.resource(physics.frame).point(atOne), [])
    assert.deepEqual(frame.point(atOne), [Entity.ref(state.world.rows(inspect)[2]!.entity)])
    const copy = yield* scene.restore(scene.checkpoint(state))
    assert.deepEqual(copy.world.resource(physics.frame).point(atOne), frame.point(atOne))
    assert.equal(scene.checkpoint(scene.step(copy).state), scene.checkpoint(next))
    assert.throws(() => frame.raycast(origin, origin, 1), /direction/)
    assert.throws(() => frame.raycast(origin, east, -1), /distance/)
  }))

it.effect("collision masks are mutual and sensor transitions are ordered across substeps", () =>
  Effect.gen(function*() {
    const physics = yield* Rapier2D.make({ ...zero, substeps: 8 })
    const gate = Body.fixed({ shape: Shape.box(0.4, 4), sensor: true, groups: Groups.make(1, 2) })
    const mover = (member: number, filter: number) =>
      Body.kinematic({ shape: Shape.circle(0.25), groups: Groups.make(member, filter) })
    const scene = arena(physics,
      Body.at(gate, { x: 0, y: 0 }),
      Body.at(mover(2, 1), { x: -2, y: 0, vx: 240 }),
      Body.at(mover(4, 1), { x: -2, y: 0, vx: 240 }),
      Body.at(mover(2, 4), { x: -2, y: 0, vx: 240 })
    )
    const next = scene.step(scene.initial({}))
    assert.deepEqual(next.events, [])
    const contacts = next.state.world.resource(physics.frame).contacts
    assert.deepEqual(contacts.map(c => [c.a.index, c.b.index, c.phase]), [[0, 1, "begin"], [0, 1, "end"]])
    assert.ok(contacts[0]!.substep < contacts[1]!.substep)
    assert.deepEqual(scene.step(next.state).state.world.resource(physics.frame).contacts, [])
  }))

it.effect("direct component writes reach the solver, impulses last one tick and contacts run afterward", () =>
  Effect.gen(function*() {
    const physics = yield* Rapier2D.make({ ...zero, substeps: 4 })
    const move = System.define("Steer", {
      phase: Phase.motion, query: Query.make({ read: { body: Body.Config }, write: {
        p: Body.Pose, v: Body.Velocity, impulse: Body.Impulse
      } })
    }).make(({ rows, tick }) => {
      rows.forEach(({ body, p, v, impulse }) => {
        if (body.kind !== "dynamic") return
        if (tick === 1) { v.x = 1; impulse.x = 2 }
        if (tick === 3) { p.x = 4; v.x = 0 }
      })
    })
    const seen: string[] = []
    const sense = System.define("Sense", {
      phase: Phase.contacts, read: { physics: physics.frame }
    }).make(({ resources }) => {
      for (const c of resources.physics.contacts) seen.push(c.phase)
    })
    const world = World.define({ ...physics, systems: [sense, ...physics.systems, move] })
    const scene = Scene.define({ ...plain, world }).logic({
      init({ world }) {
        const box = Body.dynamic({ shape: Shape.box(1, 1), lockRotation: true })
        world.spawn(Body.prefab, Body.at(box, { x: 0, y: 0 }))
        const zone = Body.fixed({ shape: Shape.circle(1), sensor: true })
        world.spawn(Body.prefab, Body.at(zone, { x: 0, y: 0 }))
        return {}
      }
    })
    const first = scene.step(scene.initial({})).state
    const value = first.world.rows(inspect)[0]!
    assert.equal(value.velocity.x, 3)
    assert.equal(value.impulse.x, 0)
    assert.ok(Math.abs(value.pose.x - 0.05) < 0.00001)
    const second = scene.step(first).state
    assert.equal(second.world.rows(inspect)[0]!.velocity.x, 3)
    const third = scene.step(second).state
    assert.equal(third.world.rows(inspect)[0]!.pose.x, 4)
    assert.deepEqual(seen, ["begin", "stay", "end"])
  }))

it.effect("despawn, slot reuse and shape changes retire contacts without transferring the old generation", () =>
  Effect.gen(function*() {
    const physics = yield* Rapier2D.make(zero)
    const sensor = Body.fixed({ sensor: true, shape: Shape.circle(1) })
    const unit = Body.dynamic({ shape: Shape.circle(0.2) })
    const at = { x: 0, y: 0 }
    const world = World.define(physics)
    const scene = Scene.define({ ...plain, world }).logic({
      init({ world }) {
        world.spawn(Body.prefab, Body.at(sensor, at))
        world.spawn(Body.prefab, Body.at(unit, at))
        return {}
      },
      step($) {
        const rows = $.world.rows(inspect)
        if ($.tick === 1) $.world.despawn(rows[1]!.entity)
        if ($.tick === 2) $.world.spawn(Body.prefab, Body.at(unit, at))
        if ($.tick === 3) $.world.set(rows[1]!.entity, Body.Config, Body.dynamic({ shape: Shape.box(0.2, 0.2) }))
        return $.model
      }
    })
    let state = scene.initial({})
    const trace: [number, string, number][] = []
    for (let tick = 1; tick <= 5; tick++) {
      state = scene.step(state).state
      for (const c of state.world.resource(physics.frame).contacts) {
        trace.push([tick, c.phase, c.b.generation])
        if (tick === 2) assert.ok(Option.isNone(state.world.resolve(c.b)))
      }
      state = yield* scene.restore(scene.checkpoint(state))
    }
    assert.deepEqual(trace, [
      [1, "begin", 1], [2, "end", 1], [3, "begin", 2],
      [4, "end", 2], [4, "begin", 2], [5, "stay", 2]
    ])
  }))

it.effect("a failed solver input or later system cannot advance the last published state", () =>
  Effect.gen(function*() {
    const physics = yield* Rapier2D.make(zero)
    const input = Input.layout({ bad: Input.button(), fail: Input.button() })
    const edit = System.define("Edit", {
      phase: Phase.motion, input, query: Query.make({ write: { impulse: Body.Impulse } })
    }).make(({ rows, input }) => {
      if (input.bad) rows.forEach(({ impulse }) => { impulse.y = 1 })
    })
    const fail = System.define("Fail", { phase: Phase.cleanup, input }).make(({ input }) => {
      if (input.fail) throw new Error("After physics")
    })
    const world = World.define({ ...physics, systems: [edit, ...physics.systems, fail] })
    const scene = Scene.define({ ...plain, world, input }).logic({
      init({ world }) {
        world.spawn(Body.prefab, Body.at(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: 0, vx: 3 }))
        world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.circle(1) }), { x: 10, y: 0 }))
        return {}
      }
    })
    const start = scene.step(scene.initial({})).state
    const saved = scene.checkpoint(start)
    const expected = scene.checkpoint(scene.step(start).state)
    for (const input of [{ bad: true }, { fail: true }]) {
      assert.throws(() => scene.step(start, { input }), /Only dynamic|After physics/)
      assert.equal(scene.checkpoint(start), saved)
      assert.equal(scene.checkpoint(scene.step(start).state), expected)
    }
  }))

it.effect("restore rejects corrupted snapshots, incompatible settings and invalid body mappings", () =>
  Effect.gen(function*() {
    const physics = yield* Rapier2D.make()
    const spec = Body.at(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: 0 })
    const scene = arena(physics, spec)
    const state = scene.step(scene.initial({})).state
    const saved = scene.checkpoint(state)
    const json = JSON.parse(saved)
    const frame = json.world.resources[0]
    for (const patch of [
      { version: "old" }, { checksum: -1 }, { bytes: "broken" }, { unexpected: true },
      { links: [] }, { links: [{ ...frame.links[0], body: 99 }] },
      { links: [{ ...frame.links[0], entity: { index: 0, generation: 3 } }] },
      { links: [{ ...frame.links[0], collider: 99 }] }
    ]) {
      json.world.resources[0] = { ...frame, ...patch }
      assert.ok((yield* Effect.flip(scene.restore(JSON.stringify(json)))) instanceof Scene.InvalidCheckpoint)
    }
    const other = arena(yield* Rapier2D.make({ substeps: 3 }), spec)
    assert.ok((yield* Effect.flip(other.restore(saved))) instanceof Scene.InvalidCheckpoint)
    assert.equal(scene.checkpoint(state), saved)
  }))

it.effect("scoped solvers are independent and released frames cannot access native resources", () => Effect.gen(function*() {
  const make = () => Effect.scoped(Effect.gen(function*() {
    const physics = yield* Rapier2D.make()
    const scene = arena(physics, Body.at(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: 0 }))
    const state = scene.step(scene.initial({})).state
    const frame = state.world.resource(physics.frame)
    return { frame, scene, state, save: scene.checkpoint(state) }
  }))
  const [a, b] = yield* Effect.all([make(), make()], { concurrency: 2 })
  assert.equal(a.save, b.save)
  assert.throws(() => a.frame.point({ x: 0, y: 0 }), /scope has closed/)
  assert.throws(() => b.scene.step(b.state), /scope has closed/)
  assert.equal(b.scene.checkpoint(b.state), b.save)
}))

it.effect("invalid dimensions, collision groups, settings and undeclared contact events fail early", () =>
  Effect.gen(function*() {
    assert.throws(() => Shape.circle(0))
    assert.throws(() => Shape.box(-1, 2))
    assert.throws(() => Shape.capsule(1, Infinity))
    assert.throws(() => Groups.make(0x10000))
    assert.throws(() => Groups.make(1, -1))
    assert.throws(() => Body.dynamic({ shape: Shape.circle(1), restitution: 1.2 }))
    assert.throws(() => Physics2D.define({ substeps: 0 }))
    assert.throws(() => Physics2D.define({ gravity: { x: 0, y: NaN } }))
    assert.throws(() => Scene.define({ ...plain, messages: [Physics2D.Contact] }).logic({
      init: () => ({}), update: { Contact: $ => $.model }
    }), /Missing engine producer/)
  }))

it.effect("a physical contact routes a match after the sensor has updated the scene model", () =>
  Effect.scoped(Effect.gen(function*() {
    const physics = yield* Rapier2D.make(settings)
    const { Drop, Landing, DropView } = drop(physics)
    const match = yield* Story.run(DropView, { actions: [Pad] })
    yield* match.tick(45)
    assert.equal((yield* match.model(Landing))?.crossed, true)
    yield* match.tick(15)
    // The page swaps the falling world for the result, so the landing session is no longer there to read.
    assert.equal(yield* match.model(Landing), undefined)
    assert.equal((yield* match.model(Drop))?.ticks, 60)
  })))
