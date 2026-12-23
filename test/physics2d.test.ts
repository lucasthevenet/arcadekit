import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Story } from "arcadekit/testing"
import { Effect, Exit, Layer, Option, Scope } from "effect"
import { Input, Player, Scene, Session } from "arcadekit"
import { Entity, Phase, Query, System, World } from "arcadekit/ecs"
import { Body, Groups, Physics2D, Shape } from "arcadekit/physics/2d"
import { Physics3D } from "arcadekit/physics/3d"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Drop, DropView, Pad } from "../examples/landing/landing-canvas.ts"
import { Landed, Landing, LandingLogic, physics as landing } from "../examples/landing/landing.ts"

const inspect = Query.make({ read: Body.parts })
const zero = { gravity: { x: 0, y: 0 } }

function arena(physics: Physics2D.Integration, ...bodies: ReturnType<typeof Body.at>[]) {
  const Arena = Scene.simulation({ name: "Physics", world: World.define(physics) })
  return {
    Arena,
    ArenaLogic: Arena.logic({
      init({ world }) {
        for (const b of bodies) world.spawn(Body.prefab, b)
        return {}
      }
    })
  }
}

it.effect("a sensor admits the ball, a solid stops it and mid-contact restore preserves each tick", () =>
  Effect.gen(function*() {
    // Only the solver may produce a contact, so a scene that declares another engine's message has no producer.
    assert.throws(() => Scene.simulation({
      name: "Physics", world: World.define(landing), messages: [Physics3D.Contact]
    }).logic({ update: { Contact: $ => $.model } }), /missing engine producer/)

    const live = Story.simulate(LandingLogic)
    const report: [number, boolean, string][] = []
    const read = () => live.world(Landing)!.resource(landing.frame)
    for (let i = 0; i < 42; i++) {
      live.tick()
      for (const e of read().contacts) if (e.phase !== "stay") report.push([live.state.tick, e.sensor, e.phase])
    }
    const checkpoint = live.checkpoint()
    assert.equal(read().contacts[0]!.phase, "stay")
    const gate = read()
    assert.deepEqual(gate.manifolds(gate.contacts[0]!.a, gate.contacts[0]!.b), [])
    const clone = Story.simulate(LandingLogic)
    clone.restore(checkpoint)
    assert.equal(clone.checkpoint(), checkpoint)
    let seen = live.events.length
    let copied = clone.events.length
    for (let i = 43; i <= 90; i++) {
      live.tick()
      clone.tick()
      const facts = live.events.slice(seen)
      seen = live.events.length
      const mirrored = clone.events.slice(copied)
      copied = clone.events.length
      assert.deepEqual(mirrored, facts)
      assert.equal(clone.checkpoint(), live.checkpoint())
      assert.deepEqual(clone.world(Landing)!.resource(landing.frame).contacts, read().contacts)
      assert.deepEqual(facts.map(e => e.tag), live.state.tick === 60 ? ["Landed"] : [])
      for (const e of read().contacts) {
        assert.equal(e.a.index < e.b.index, true)
        if (e.phase !== "stay") report.push([live.state.tick, e.sensor, e.phase])
      }
    }
    assert.deepEqual(report, [[41, true, "begin"], [47, true, "end"], [60, false, "begin"]])
    assert.deepEqual(live.model(Landing), { crossed: true, landed: true })
    assert.ok(Math.abs(live.world(Landing)!.rows(inspect)[2]!.pose.y - 0.25) < 0.01)
    const frame = read()
    const { a, b } = frame.contacts[0]!
    const [contact] = frame.manifolds(a, b)
    assert.equal(contact!.normal.y, 1)
    assert.equal(frame.manifolds(b, a)[0]!.normal.y, -1)
    assert.ok(Math.abs(contact!.points[0]!.y) < 0.01)
    assert.ok(contact!.impulse > 0)
    assert.ok(Object.isFrozen(contact!.points[0]))
    assert.deepEqual(frame.manifolds(a, { ...b, generation: 99 }), [])
    const restored = Story.simulate(LandingLogic)
    restored.restore(live.checkpoint())
    assert.deepEqual(restored.world(Landing)!.resource(landing.frame).manifolds(a, b), [contact])
    // The fact the solver's contact produced carries the tick the ball landed on.
    assert.deepEqual(live.events.map(fact => fact.body), [new Landed({ ticks: 60 })])
  }).pipe(Effect.provide(landing.layer)))

it.effect("queries normalize directions, apply filters, expose portable refs and keep older frames readable", () =>
  Effect.gen(function*() {
    const physics = yield* Rapier2D.make(zero)
    const { Arena, ArenaLogic } = arena(physics,
      Body.at(Body.fixed({ shape: Shape.box(2, 2), groups: Groups.make(1) }), { x: 3, y: 0 }),
      Body.at(Body.fixed({ shape: Shape.circle(0.5), sensor: true, groups: Groups.make(2) }), { x: 1, y: 0 }),
      Body.at(Body.kinematic({ shape: Shape.capsule(1, 0.25) }), { x: 0, y: 5, vx: 60 })
    )
    const story = Story.simulate(ArenaLogic)
    story.tick()
    const world = story.world(Arena)!
    const frame = world.resource(physics.frame)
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
    assert.equal(Option.getOrThrow(world.resolve(solid.entity)), world.rows(inspect)[0]!.entity)
    const atOne = { x: 1, y: 5 }
    const saved = story.checkpoint()
    story.tick()
    assert.deepEqual(story.world(Arena)!.resource(physics.frame).point(atOne), [])
    assert.deepEqual(frame.point(atOne), [Entity.ref(world.rows(inspect)[2]!.entity)])
    const copy = Story.simulate(ArenaLogic)
    copy.restore(saved)
    assert.deepEqual(copy.world(Arena)!.resource(physics.frame).point(atOne), frame.point(atOne))
    copy.tick()
    assert.equal(copy.checkpoint(), story.checkpoint())
    assert.throws(() => frame.raycast(origin, origin, 1), /direction/)
    assert.throws(() => frame.raycast(origin, east, -1), /distance/)
  }))

it.effect("collision masks are mutual and sensor transitions are ordered across substeps", () =>
  Effect.gen(function*() {
    const physics = yield* Rapier2D.make({ ...zero, substeps: 8 })
    const gate = Body.fixed({ shape: Shape.box(0.4, 4), sensor: true, groups: Groups.make(1, 2) })
    const mover = (member: number, filter: number) =>
      Body.kinematic({ shape: Shape.circle(0.25), groups: Groups.make(member, filter) })
    const { Arena, ArenaLogic } = arena(physics,
      Body.at(gate, { x: 0, y: 0 }),
      Body.at(mover(2, 1), { x: -2, y: 0, vx: 240 }),
      Body.at(mover(4, 1), { x: -2, y: 0, vx: 240 }),
      Body.at(mover(2, 4), { x: -2, y: 0, vx: 240 })
    )
    const story = Story.simulate(ArenaLogic)
    story.tick()
    assert.deepEqual(story.events, [])
    const contacts = story.world(Arena)!.resource(physics.frame).contacts
    assert.deepEqual(contacts.map(c => [c.a.index, c.b.index, c.phase]), [[0, 1, "begin"], [0, 1, "end"]])
    assert.ok(contacts[0]!.substep < contacts[1]!.substep)
    story.tick()
    assert.deepEqual(story.world(Arena)!.resource(physics.frame).contacts, [])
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
    const Studio = Scene.simulation({ name: "Physics", world })
    const StudioLogic = Studio.logic({
      init({ world }) {
        const box = Body.dynamic({ shape: Shape.box(1, 1), lockRotation: true })
        world.spawn(Body.prefab, Body.at(box, { x: 0, y: 0 }))
        const zone = Body.fixed({ shape: Shape.circle(1), sensor: true })
        world.spawn(Body.prefab, Body.at(zone, { x: 0, y: 0 }))
        return {}
      }
    })
    const story = Story.simulate(StudioLogic)
    story.tick()
    const value = story.world(Studio)!.rows(inspect)[0]!
    assert.equal(value.velocity.x, 3)
    assert.equal(value.impulse.x, 0)
    assert.ok(Math.abs(value.pose.x - 0.05) < 0.00001)
    story.tick()
    assert.equal(story.world(Studio)!.rows(inspect)[0]!.velocity.x, 3)
    story.tick()
    assert.equal(story.world(Studio)!.rows(inspect)[0]!.pose.x, 4)
    assert.deepEqual(seen, ["begin", "stay", "end"])
  }))

it.effect("despawn, slot reuse and shape changes retire contacts without transferring the old generation", () =>
  Effect.gen(function*() {
    const physics = yield* Rapier2D.make(zero)
    const sensor = Body.fixed({ sensor: true, shape: Shape.circle(1) })
    const unit = Body.dynamic({ shape: Shape.circle(0.2) })
    const at = { x: 0, y: 0 }
    const Yard = Scene.simulation({ name: "Physics", world: World.define(physics) })
    const YardLogic = Yard.logic({
      init({ world }) {
        world.spawn(Body.prefab, Body.at(sensor, at))
        world.spawn(Body.prefab, Body.at(unit, at))
        return {}
      },
      step($) {
        if ($.tick === 1) return $.write(world => void world.despawn(world.rows(inspect)[1]!.entity))
        if ($.tick === 2) return $.write(world => void world.spawn(Body.prefab, Body.at(unit, at)))
        if ($.tick === 3) {
          return $.write(world => {
            world.set(world.rows(inspect)[1]!.entity, Body.Config, Body.dynamic({ shape: Shape.box(0.2, 0.2) }))
          })
        }
        return $
      }
    })
    let story = Story.simulate(YardLogic)
    const trace: [number, string, number][] = []
    for (let tick = 1; tick <= 5; tick++) {
      story.tick()
      const world = story.world(Yard)!
      for (const c of world.resource(physics.frame).contacts) {
        trace.push([tick, c.phase, c.b.generation])
        if (tick === 2) assert.ok(Option.isNone(world.resolve(c.b)))
      }
      const saved = story.checkpoint()
      story = Story.simulate(YardLogic)
      story.restore(saved)
    }
    assert.deepEqual(trace, [
      [1, "begin", 1], [2, "end", 1], [3, "begin", 2],
      [4, "end", 2], [4, "begin", 2], [5, "stay", 2]
    ])
  }))

it.effect("a failed solver input or later system cannot advance the last published state", () =>
  Effect.gen(function*() {
    const physics = yield* Rapier2D.make(zero)
    const Keys = Input.actions("physics2d", {
      bad: Input.button([Input.key("KeyB")]),
      fail: Input.button([Input.key("KeyF")])
    })
    const edit = System.define("Edit", {
      phase: Phase.motion, actions: { bad: Keys.bad }, query: Query.make({ write: { impulse: Body.Impulse } })
    }).make(({ rows, seats }) => {
      if (seats.some(seat => seat.input.bad)) rows.forEach(({ impulse }) => { impulse.y = 1 })
    })
    const fail = System.define("Fail", { phase: Phase.cleanup, actions: { fail: Keys.fail } }).make(({ seats }) => {
      if (seats.some(seat => seat.input.fail)) throw new Error("After physics")
    })
    const world = World.define({ ...physics, systems: [edit, ...physics.systems, fail] })
    const Studio = Scene.simulation({ name: "Physics", world, input: { bad: Keys.bad, fail: Keys.fail } })
    const StudioLogic = Studio.logic({
      init({ world }) {
        world.spawn(Body.prefab, Body.at(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: 0, vx: 3 }))
        world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.circle(1) }), { x: 10, y: 0 }))
        return {}
      }
    })
    const start = Story.simulate(StudioLogic)
    start.tick()
    const saved = start.checkpoint()
    const ahead = Story.simulate(StudioLogic)
    ahead.restore(saved)
    ahead.tick()
    const expected = ahead.checkpoint()
    for (const action of [Keys.bad, Keys.fail]) {
      const story = Story.simulate(StudioLogic)
      story.restore(saved)
      story.hold(Player.Id.make("0"), action, true)
      assert.throws(() => story.tick(), /Only dynamic|After physics/)
      assert.equal(story.checkpoint(), saved)
      story.hold(Player.Id.make("0"), action, false)
      story.tick()
      assert.equal(story.checkpoint(), expected)
    }
  }))

it.effect("restore rejects corrupted snapshots, incompatible settings and invalid body mappings", () =>
  Effect.gen(function*() {
    const physics = yield* Rapier2D.make()
    const spec = Body.at(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: 0 })
    const { ArenaLogic } = arena(physics, spec)
    const story = Story.simulate(ArenaLogic)
    story.tick()
    const saved = story.checkpoint()
    const json = JSON.parse(saved)
    const frame = json.nodes[0].world.resources[0]
    assert.equal(frame.version, "rapier2d/0.21.0/1")
    for (const patch of [
      { version: "old" }, { checksum: -1 }, { bytes: "broken" }, { unexpected: true },
      { links: [] }, { links: [{ ...frame.links[0], body: 99 }] },
      { links: [{ ...frame.links[0], entity: { index: 0, generation: 3 } }] },
      { links: [{ ...frame.links[0], collider: 99 }] }
    ]) {
      json.nodes[0].world.resources[0] = { ...frame, ...patch }
      assert.throws(() => story.restore(JSON.stringify(json)), Session.InvalidCheckpoint)
    }
    const other = arena(yield* Rapier2D.make({ substeps: 3 }), spec)
    assert.throws(() => Story.simulate(other.ArenaLogic).restore(saved), Session.InvalidCheckpoint)
    assert.equal(story.checkpoint(), saved)
  }))

it.effect("scoped solvers are independent and released frames cannot access native resources", () => Effect.gen(function*() {
  const make = () => Effect.scoped(Effect.gen(function*() {
    const physics = yield* Rapier2D.make()
    const { Arena, ArenaLogic } = arena(physics, Body.at(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: 0 }))
    const story = Story.simulate(ArenaLogic)
    story.tick()
    const frame = story.world(Arena)!.resource(physics.frame)
    return { frame, story, save: story.checkpoint() }
  }))
  const [a, b] = yield* Effect.all([make(), make()], { concurrency: 2 })
  assert.equal(a.save, b.save)
  assert.throws(() => a.frame.point({ x: 0, y: 0 }), /scope has closed/)
  assert.throws(() => b.story.tick(), /scope has closed/)
  assert.equal(b.story.checkpoint(), b.save)
}))

it.effect("a scene declared before its solver loads matches one built from make and cannot start without the layer", () =>
  Effect.gen(function*() {
    const options = { substeps: 2 }
    const bodies = [
      Body.at(Body.fixed({ shape: Shape.box(12, 0.5) }), { x: 0, y: -0.25 }),
      Body.at(Body.dynamic({ shape: Shape.circle(0.25) }), { x: 0, y: 1 })
    ]
    const land = ({ Arena, ArenaLogic }: ReturnType<typeof arena>, physics: Physics2D.Integration) => {
      const story = Story.simulate(ArenaLogic)
      story.tick(40)
      assert.equal(story.world(Arena)!.resource(physics.frame).contacts.length, 1)
      return story.checkpoint()
    }
    const physics = Rapier2D.define(options)
    const scene = arena(physics, ...bodies)
    assert.throws(() => Story.simulate(scene.ArenaLogic), /scope has closed or was never opened.*`layer`/)
    const declared = yield* Effect.sync(() => land(scene, physics)).pipe(Effect.provide(physics.layer))
    const acquired = yield* Effect.scoped(Effect.map(Rapier2D.make(options), made => land(arena(made, ...bodies), made)))
    assert.equal(declared, acquired)
  }))

it.effect("a definition runs until its last scope closes, and opening it again resumes the same session", () =>
  Effect.gen(function*() {
    const physics = Rapier2D.define(zero)
    const { Arena, ArenaLogic } = arena(physics,
      Body.at(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: 0, vx: 60 }))
    const open = Effect.gen(function*() {
      const scope = yield* Scope.make()
      yield* Layer.buildWithScope(physics.layer, scope)
      return Scope.close(scope, Exit.void)
    })
    const [closeOne, closeTwo] = yield* Effect.all([open, open], { concurrency: 2 })
    const story = Story.simulate(ArenaLogic)
    story.tick()
    const frame = story.world(Arena)!.resource(physics.frame)
    const found = frame.point({ x: 1, y: 0 })
    assert.equal(found.length, 1)
    yield* closeOne
    story.tick()
    yield* closeTwo
    assert.throws(() => story.tick(), /scope has closed/)
    assert.throws(() => frame.point({ x: 1, y: 0 }), /scope has closed/)

    const close = yield* open
    story.tick()
    assert.deepEqual(frame.point({ x: 1, y: 0 }), found)
    const steady = Story.simulate(ArenaLogic)
    steady.tick(3)
    assert.equal(story.checkpoint(), steady.checkpoint())
    yield* close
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
    assert.throws(() => Rapier2D.define({ substeps: 0 }), RangeError)
    assert.throws(() => Rapier2D.make({ substeps: 0 }), RangeError)
    assert.throws(() => Scene.simulation({ name: "Physics", messages: [Physics2D.Contact] }).logic({
      update: { Contact: $ => $.model }
    }), /missing engine producer/)
  }))

it.effect("a physical contact routes a match after the sensor has updated the scene model", () =>
  Effect.scoped(Effect.gen(function*() {
    const match = yield* Story.run(DropView, { actions: [Pad] })
    yield* match.tick(45)
    assert.equal((yield* match.model(Landing))?.crossed, true)
    yield* match.tick(15)
    // The page swaps the falling world for the result, so the landing session is no longer there to read.
    assert.equal(yield* match.model(Landing), undefined)
    assert.equal((yield* match.model(Drop))?.ticks, 60)
  })).pipe(Effect.provide(landing.layer)))
