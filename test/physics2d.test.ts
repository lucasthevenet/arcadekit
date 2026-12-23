import { strict as assert } from "node:assert"
import Rapier from "@dimforge/rapier2d-compat"
import { it } from "@effect/vitest"
import { Story } from "arcadekit/testing"
import { Effect, Layer, Option } from "effect"
import { vi } from "vitest"
import { Input, Player, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Entity, Phase, Query, System, World } from "arcadekit/ecs"
import { Body, Groups, Physics2D, Shape } from "arcadekit/physics/2d"
import { Physics3D } from "arcadekit/physics/3d"
import { Plugin } from "arcadekit/plugins"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Drop, DropView, Pad } from "../examples/landing/landing-canvas.ts"
import { Landed, Landing, LandingLogic, physics as landing } from "../examples/landing/landing.ts"

const inspect = Query.make({ read: Body.parts })
const zero = { gravity: { x: 0, y: 0 } }

function arena(physics: Physics2D.Definition, ...bodies: ReturnType<typeof Body.at>[]) {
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

    const live = yield* Story.simulate(LandingLogic)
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
    const clone = yield* Story.simulate(LandingLogic)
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
    const restored = yield* Story.simulate(LandingLogic)
    restored.restore(live.checkpoint())
    assert.deepEqual(restored.world(Landing)!.resource(landing.frame).manifolds(a, b), [contact])
    // The fact the solver's contact produced carries the tick the ball landed on.
    assert.deepEqual(live.events.map(fact => fact.body), [new Landed({ ticks: 60 })])
  }).pipe(Effect.provide(Rapier2D.layer)))

it.effect("queries normalize directions, apply filters, expose portable refs and keep older frames readable", () =>
  Effect.gen(function*() {
    const physics = Physics2D.define(zero)
    const { Arena, ArenaLogic } = arena(physics,
      Body.at(Body.fixed({ shape: Shape.box(2, 2), groups: Groups.make(1) }), { x: 3, y: 0 }),
      Body.at(Body.fixed({ shape: Shape.circle(0.5), sensor: true, groups: Groups.make(2) }), { x: 1, y: 0 }),
      Body.at(Body.kinematic({ shape: Shape.capsule(1, 0.25) }), { x: 0, y: 5, vx: 60 })
    )
    const story = yield* Story.simulate(ArenaLogic)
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
    const copy = yield* Story.simulate(ArenaLogic)
    copy.restore(saved)
    assert.deepEqual(copy.world(Arena)!.resource(physics.frame).point(atOne), frame.point(atOne))
    copy.tick()
    assert.equal(copy.checkpoint(), story.checkpoint())
    assert.throws(() => frame.raycast(origin, origin, 1), /direction/)
    assert.throws(() => frame.raycast(origin, east, -1), /distance/)
  }).pipe(Effect.provide(Rapier2D.layer)))

it.effect("collision masks are mutual and sensor transitions are ordered across substeps", () =>
  Effect.gen(function*() {
    const physics = Physics2D.define({ ...zero, substeps: 8 })
    const gate = Body.fixed({ shape: Shape.box(0.4, 4), sensor: true, groups: Groups.make(1, 2) })
    const mover = (member: number, filter: number) =>
      Body.kinematic({ shape: Shape.circle(0.25), groups: Groups.make(member, filter) })
    const { Arena, ArenaLogic } = arena(physics,
      Body.at(gate, { x: 0, y: 0 }),
      Body.at(mover(2, 1), { x: -2, y: 0, vx: 240 }),
      Body.at(mover(4, 1), { x: -2, y: 0, vx: 240 }),
      Body.at(mover(2, 4), { x: -2, y: 0, vx: 240 })
    )
    const story = yield* Story.simulate(ArenaLogic)
    story.tick()
    assert.deepEqual(story.events, [])
    const contacts = story.world(Arena)!.resource(physics.frame).contacts
    assert.deepEqual(contacts.map(c => [c.a.index, c.b.index, c.phase]), [[0, 1, "begin"], [0, 1, "end"]])
    assert.ok(contacts[0]!.substep < contacts[1]!.substep)
    story.tick()
    assert.deepEqual(story.world(Arena)!.resource(physics.frame).contacts, [])
  }).pipe(Effect.provide(Rapier2D.layer)))

it.effect("direct component writes reach the solver, impulses last one tick and contacts run afterward", () =>
  Effect.gen(function*() {
    const physics = Physics2D.define({ ...zero, substeps: 4 })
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
    const story = yield* Story.simulate(StudioLogic)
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
  }).pipe(Effect.provide(Rapier2D.layer)))

it.effect("despawn, slot reuse and shape changes retire contacts without transferring the old generation", () =>
  Effect.gen(function*() {
    const physics = Physics2D.define(zero)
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
    let story = yield* Story.simulate(YardLogic)
    const trace: [number, string, number][] = []
    for (let tick = 1; tick <= 5; tick++) {
      story.tick()
      const world = story.world(Yard)!
      for (const c of world.resource(physics.frame).contacts) {
        trace.push([tick, c.phase, c.b.generation])
        if (tick === 2) assert.ok(Option.isNone(world.resolve(c.b)))
      }
      const saved = story.checkpoint()
      story = yield* Story.simulate(YardLogic)
      story.restore(saved)
    }
    assert.deepEqual(trace, [
      [1, "begin", 1], [2, "end", 1], [3, "begin", 2],
      [4, "end", 2], [4, "begin", 2], [5, "stay", 2]
    ])
  }).pipe(Effect.provide(Rapier2D.layer)))

it.effect("a failed solver input or later system cannot advance the last published state", () =>
  Effect.gen(function*() {
    const physics = Physics2D.define(zero)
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
    const start = yield* Story.simulate(StudioLogic)
    start.tick()
    const saved = start.checkpoint()
    const ahead = yield* Story.simulate(StudioLogic)
    ahead.restore(saved)
    ahead.tick()
    const expected = ahead.checkpoint()
    for (const action of [Keys.bad, Keys.fail]) {
      const story = yield* Story.simulate(StudioLogic)
      story.restore(saved)
      story.hold(Player.Id.make("0"), action, true)
      assert.throws(() => story.tick(), /Only dynamic|After physics/)
      assert.equal(story.checkpoint(), saved)
      story.hold(Player.Id.make("0"), action, false)
      story.tick()
      assert.equal(story.checkpoint(), expected)
    }
  }).pipe(Effect.provide(Rapier2D.layer)))

it.effect("restore rejects corrupted snapshots, incompatible settings and invalid body mappings", () =>
  Effect.gen(function*() {
    const physics = Physics2D.define()
    const spec = Body.at(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: 0 })
    const { ArenaLogic } = arena(physics, spec)
    const story = yield* Story.simulate(ArenaLogic)
    story.tick()
    const saved = story.checkpoint()
    const json = JSON.parse(saved)
    const frame = json.nodes[0].world.resources[0]
    assert.equal(frame.solver, "rapier2d/0.21.0/1")
    for (const patch of [
      { solver: "old" }, { solver: undefined }, { checksum: -1 }, { bytes: "broken" }, { unexpected: true },
      { links: [] }, { links: [{ ...frame.links[0], body: 99 }] },
      { links: [{ ...frame.links[0], entity: { index: 0, generation: 3 } }] },
      { links: [{ ...frame.links[0], collider: 99 }] }
    ]) {
      json.nodes[0].world.resources[0] = { ...frame, ...patch }
      assert.throws(() => story.restore(JSON.stringify(json)), Session.InvalidCheckpoint)
    }
    // A frame is empty or whole, and an empty one holds its settings alone.
    const { settings } = frame
    for (const partial of [{ settings, contacts: [] }, { settings, links: [] }, { settings, bytes: "" }, {}]) {
      json.nodes[0].world.resources[0] = partial
      assert.throws(() => story.restore(JSON.stringify(json)), Session.InvalidCheckpoint)
    }
    const other = yield* Story.simulate(arena(Physics2D.define({ substeps: 3 }), spec).ArenaLogic)
    assert.throws(() => other.restore(saved), Session.InvalidCheckpoint)
    assert.equal(story.checkpoint(), saved)
  }).pipe(Effect.provide(Rapier2D.layer)))

it.effect("scoped solvers are independent and released frames cannot access native resources", () => Effect.gen(function*() {
  const physics = Physics2D.define()
  const { Arena, ArenaLogic } = arena(physics, Body.at(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: 0 }))
  const play = Effect.gen(function*() {
    const story = yield* Story.simulate(ArenaLogic)
    story.tick()
    const frame = story.world(Arena)!.resource(physics.frame)
    return { frame, story, save: story.checkpoint() }
  }).pipe(Effect.provide(Rapier2D.layer))
  const [a, b] = yield* Effect.all([play, play], { concurrency: 2 })
  assert.equal(a.save, b.save)
  assert.throws(() => a.frame.point({ x: 0, y: 0 }), /scope has closed/)
  assert.throws(() => b.story.tick(), /scope has closed/)
  assert.equal(b.story.checkpoint(), b.save)
  // The next program that is given the layer carries on from the save.
  yield* Effect.gen(function*() {
    const resumed = yield* Session.run(Session.local(ArenaLogic, { resume: b.save }))
    const steady = yield* Session.run(Session.local(ArenaLogic))
    yield* resumed.tick()
    yield* steady.tick()
    yield* steady.tick()
    assert.equal(resumed.checkpoint(), steady.checkpoint())
  }).pipe(Effect.provide(Rapier2D.layer))
}))

/** A solver that says it is another version and counts its steps, over the real one. */
const counted = (version: string, steps: string[]) =>
  Layer.effect(Physics2D.Engine)(Effect.map(Physics2D.Engine, engine => ({
    version,
    step(...input: Parameters<typeof engine.step>) {
      steps.push(version)
      return { ...engine.step(...input), solver: version }
    },
    restore: engine.restore
  }))).pipe(Layer.provide(Rapier2D.layer))

const drop = Physics2D.define()
const { Arena: Falling, ArenaLogic: FallingLogic } = arena(drop,
  Body.at(Body.dynamic({ shape: Shape.circle(0.5) }), { x: 0, y: 5 }))

it.effect("a session keeps the solver of the program that opened it, whichever program ticks it", () =>
  Effect.gen(function*() {
    const steps: string[] = []
    const play = (version: string) => Effect.gen(function*() {
      const game = yield* Session.run(Session.local(FallingLogic))
      for (let i = 0; i < 3; i++) {
        yield* game.tick()
        yield* Effect.yieldNow
      }
      return game.checkpoint()
    }).pipe(Effect.provide(counted(version, steps)))
    const saves = yield* Effect.all([play("one"), play("two")], { concurrency: 2 })
    const solverOf = (save: string) => JSON.parse(save).nodes[0].world.resources[0].solver
    assert.deepEqual(saves.map(solverOf), ["one", "two"])
    assert.deepEqual([...steps].sort(), ["one", "one", "one", "two", "two", "two"])
    assert.notDeepEqual(steps, [...steps].sort(), "the two programs should have run side by side")

    yield* Effect.gen(function*() {
      const game = yield* Session.run(Session.local(FallingLogic))
      yield* game.tick().pipe(Effect.provide(counted("inner", steps)))
      assert.equal(solverOf(game.checkpoint()), "outer")
    }).pipe(Effect.provide(counted("outer", steps)))
  }))

it.effect("a solver of another version refuses a save and a frame it did not write", () => Effect.gen(function*() {
  const refusal = /saved by rapier2d\/0\.21\.0\/1, and this program runs next/
  const { frame, save } = yield* Effect.gen(function*() {
    const story = yield* Story.simulate(FallingLogic)
    story.tick()
    return { frame: story.world(Falling)!.resource(drop.frame), save: story.checkpoint() }
  }).pipe(Effect.provide(Rapier2D.layer))
  yield* Effect.gen(function*() {
    const refused = yield* Effect.flip(Session.run(Session.local(FallingLogic, { resume: save })))
    assert.ok(refused instanceof Session.InvalidCheckpoint)
    assert.match(refused.message, refusal)
    const Borrowed = Scene.simulation({ name: "Physics", world: World.define(drop) })
    const story = yield* Story.simulate(Borrowed.logic({
      init: ({ world }) => {
        world.setResource(drop.frame, frame)
        return {}
      }
    }))
    assert.throws(() => story.tick(), refusal)
  }).pipe(Effect.provide(counted("next", [])))
}))

it.effect("two definitions under one layer keep their own gravity, wherever their scenes sit", () => Effect.gen(function*() {
  const ball = Body.at(Body.dynamic({ shape: Shape.circle(0.5) }), { x: 0, y: 5, vx: 1 })
  const falls = (name: string, y: number) => {
    const Falls = Scene.simulation({ name, world: World.define(Physics2D.define({ gravity: { x: 0, y } })) })
    return {
      Falls,
      FallsLogic: Falls.logic({ init: ({ world }) => { world.spawn(Body.prefab, ball); return {} } })
    }
  }
  const earth = falls("Earth", -9.81), moon = falls("Moon", -1.62)
  const Pair = Scene.simulation({ name: "Pair" })
  const both = yield* Story.simulate(Pair.logic({
    children: () => ({ earth: Scene.child(earth.FallsLogic), moon: Scene.child(moon.FallsLogic) })
  }))
  both.tick(30)
  const landed: number[] = []
  for (const { Falls, FallsLogic } of [earth, moon]) {
    const alone = yield* Story.simulate(FallsLogic)
    alone.tick(30)
    const rows = alone.world(Falls)!.rows(inspect)
    assert.deepEqual(both.world(Falls)!.rows(inspect), rows)
    landed.push(rows[0]!.pose.y)
  }
  assert.ok(landed[0]! < 4 && landed[1]! > 4.7, `fell to ${landed}`)
}).pipe(Effect.provide(Rapier2D.layer)))

it.effect("matches of one scene that tick in turn never reload each other, and more than the solver keeps still agree", () =>
  Effect.gen(function*() {
    const { ArenaLogic } = arena(landing, Body.at(Body.dynamic({ shape: Shape.circle(0.5) }), { x: 0, y: 5, vx: 1 }))
    const play = (count: number) => Effect.gen(function*() {
      const matches = yield* Effect.replicateEffect(Story.simulate(ArenaLogic), count)
      for (let i = 0; i < 5; i++) for (const match of matches) match.tick()
      return new Set(matches.map(match => match.checkpoint()))
    })
    const restore = vi.spyOn(Rapier.World, "restoreSnapshot")
    yield* Effect.addFinalizer(() => Effect.sync(() => restore.mockRestore()))
    const few = yield* play(8)
    assert.equal(restore.mock.calls.length, 0)
    const many = yield* play(40)
    assert.ok(restore.mock.calls.length > 0)
    assert.equal(few.size, 1)
    assert.deepEqual(many, few)
  }).pipe(Effect.provide(Rapier2D.layer)))

it.effect("a plugin build restores the physics it captured, and refuses damaged bytes", () => Effect.gen(function*() {
  const plan = Plugin.assemble([Plugin.define({ id: "physics", version: 1, ...drop })])
  const Plugged = Scene.simulation({ name: "Plugged", world: plan.world })
  const story = yield* Story.simulate(Plugged.logic({
    init: ({ world }) => {
      world.spawn(Body.prefab, Body.at(Body.dynamic({ shape: Shape.circle(0.5) }), { x: 0, y: 5 }))
      return {}
    }
  }))
  story.tick(10)
  const world = story.world(Plugged)!
  assert.equal(yield* Plugin.contract(plan, world), plan.digest(world))
  const saved = plan.capture(world)
  const { y } = world.rows(inspect)[0]!.pose
  const restored = yield* plan.restore(saved)
  assert.equal(restored.resource(drop.frame).point({ x: 0, y }).length, 1)
  const data = JSON.parse(saved)
  data.world.resources[0].checksum++
  const refused = yield* Effect.flip(plan.restore(JSON.stringify(data)))
  assert.equal(refused._tag, "InvalidCheckpoint")
  assert.match(refused.message, /Corrupt physics data/)
}).pipe(Effect.provide(Rapier2D.layer)))

it.effect("a world that has not ticked needs no solver, and an untyped program without one is told which", () =>
  Effect.gen(function*() {
    // What a caller without types can do. The cast is the mistake under test.
    const story = yield* Story.simulate(FallingLogic) as Effect.Effect<Story.Story>
    const frame = story.world(Falling)!.resource(drop.frame)
    const at = { x: 0, y: 5 }
    assert.deepEqual(frame.contacts, [])
    assert.deepEqual(frame.point(at), [])
    assert.deepEqual(frame.overlap(Shape.circle(1), at), [])
    assert.ok(Option.isNone(frame.raycast({ x: 0, y: 9 }, { x: 0, y: -1 }, 9)))
    const fresh = story.checkpoint()
    assert.deepEqual(Object.keys(JSON.parse(fresh).nodes[0].world.resources[0]), ["settings"])
    story.restore(fresh)
    assert.equal(story.checkpoint(), fresh)

    const missing = /Physics2D\.Engine is missing\..*Rapier2D\.layer from "@arcadekit\/rapier\/2d"/
    assert.throws(() => story.tick(), missing)
    assert.equal(story.checkpoint(), fresh)
    const save = yield* Effect.gen(function*() {
      const other = yield* Story.simulate(FallingLogic)
      other.restore(fresh)
      other.tick()
      return other.checkpoint()
    }).pipe(Effect.provide(Rapier2D.layer))
    assert.throws(() => story.restore(save), missing)
  }))

it.effect("a tree reads a resumed world before its first tick, and shows a damaged one as a rejected link", () =>
  Effect.gen(function*() {
    const source = yield* Story.simulate(FallingLogic)
    source.tick(20)
    const save = source.checkpoint()
    const json = JSON.parse(save)
    const [frame] = json.nodes[0].world.resources
    const bytes = Buffer.from(frame.bytes, "base64")
    bytes[40]! ^= 1
    json.nodes[0].world.resources[0] = { ...frame, bytes: bytes.toString("base64") }
    const damaged = JSON.stringify(json)
    const refused = yield* Effect.flip(Session.run(Session.local(FallingLogic, { resume: damaged })))
    assert.equal(refused._tag, "InvalidCheckpoint")
    assert.match(refused.message, /Corrupt physics data/)

    const { y } = source.world(Falling)!.rows(inspect)[0]!.pose
    const FallingView = Browser.scene(FallingLogic).make({ view: h => h.p("Falling") })
    const Page = Scene.local({ name: "Page" })
    const PageView = Browser.scene(Page.logic({
      children: () => ({
        // Its clock is stopped, so what the page reads is always the frame the save left behind.
        good: Session.local(FallingLogic, { key: "good", resume: save, frozen: true }),
        bad: Session.local(FallingLogic, { key: "bad", resume: damaged })
      })
    })).make({ view: h => h.main(h.children.good(FallingView), h.children.bad(FallingView)) })
    const page = yield* Story.run(PageView)
    yield* page.tick(3)
    const links = (yield* page.view(Page))!.links
    assert.equal(links.get("good")?.status, "live")
    assert.equal(links.get("bad")?.status, "rejected")
    assert.match(links.get("bad")!.reason!, /Corrupt physics data/)
    assert.equal((yield* page.world(Falling))!.resource(drop.frame).point({ x: 0, y }).length, 1)
    assert.equal(yield* page.checkpoint(Falling), save)
  }).pipe(Effect.scoped, Effect.provide(Rapier2D.layer)))

it.effect("invalid dimensions, collision groups, settings and undeclared contact events fail early", () =>
  Effect.gen(function*() {
    assert.throws(() => Shape.circle(0))
    assert.throws(() => Shape.box(-1, 2))
    assert.throws(() => Shape.capsule(1, Infinity))
    assert.throws(() => Groups.make(0x10000))
    assert.throws(() => Groups.make(1, -1))
    assert.throws(() => Body.dynamic({ shape: Shape.circle(1), restitution: 1.2 }))
    assert.throws(() => Physics2D.define({ substeps: 0 }), RangeError)
    assert.throws(() => Physics2D.define({ gravity: { x: 0, y: NaN } }))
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
  })).pipe(Effect.provide(Rapier2D.layer)))
