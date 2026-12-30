import { strict as assert } from "node:assert"
import Rapier from "@dimforge/rapier2d-compat"
import { it } from "@effect/vitest"
import { Story } from "arcadekit/testing"
import { Effect, Layer, Option } from "effect"
import { vi } from "vitest"
import { Input, type Message, Node, Player, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { type Component, Entity, Phase, Query, type Resource, System, World } from "arcadekit/ecs"
import { Body, Groups, Physics2D, Shape } from "arcadekit/physics/2d"
import { Physics3D } from "arcadekit/physics/3d"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { type EngineLayer, engines } from "./engines.ts"
import { DropView, PadKeys } from "../../arcadekit/test/fixtures/landing/landing-canvas.ts"
import { Landed, Landing, LandingGame, physics as landing } from "../../arcadekit/test/fixtures/landing/landing.ts"

const inspect = Query.make({ read: Body.parts })
const zero = { gravity: { x: 0, y: 0 } }

/** A game that is one world. */
const studio = <C extends Component.Any, R extends Resource.Any>(
  world: World.World<C, R>, setup?: (world: World.Writer<C, R>) => undefined, input: readonly Input.Group[] = []
) => Node.simulation(Node.Service<{ readonly Studio: true }>()("Studio", {
  make: () => Effect.map(World.add("World", world, setup), held => held.view)
}), { input })
/** One that holds nothing but bodies. */
const arena = (physics: Physics2D.Definition, ...bodies: ReturnType<typeof Body.at>[]) =>
  studio(World.define(physics), world => { for (const b of bodies) world.spawn(Body.prefab, b) })
/** The saved frame of the solver, in a checkpoint of such a game. */
const framesOf = (json: any) => json.tree.root.children[0].cells[0].resources

it.effect.each(engines)("a sensor admits the ball, a solid stops it and mid-contact restore preserves each tick, on $name", ({ name, layer }) =>
  Effect.gen(function*() {
    const [enters, leaves, lands] = name === "Rapier" ? [41, 47, 60] : [40, 46, 59]
    const live = yield* Story.simulate(LandingGame)
    const report: [number, boolean, string][] = []
    const read = () => live.read(({ air }) => air).resource(landing.frame)
    for (let i = 0; i < 42; i++) {
      live.tick()
      for (const e of read().contacts) if (e.phase !== "stay") report.push([live.state.tick, e.sensor, e.phase])
    }
    const checkpoint = live.checkpoint()
    assert.equal(read().contacts[0]!.phase, "stay")
    const gate = read()
    assert.deepEqual(gate.manifolds(gate.contacts[0]!.a, gate.contacts[0]!.b), [])
    const clone = yield* Story.simulate(LandingGame)
    clone.restore(checkpoint)
    assert.equal(clone.checkpoint(), checkpoint)
    let seen = live.emitted.length
    let copied = clone.emitted.length
    for (let i = 43; i <= 90; i++) {
      live.tick()
      clone.tick()
      const facts = live.emitted.slice(seen)
      seen = live.emitted.length
      const mirrored = clone.emitted.slice(copied)
      copied = clone.emitted.length
      assert.deepEqual(mirrored, facts)
      assert.equal(clone.checkpoint(), live.checkpoint())
      assert.deepEqual(clone.read(({ air }) => air).resource(landing.frame).contacts, read().contacts)
      assert.deepEqual(facts.map(e => e.tag), live.state.tick === lands ? ["Landed"] : [])
      for (const e of read().contacts) {
        assert.equal(e.a.index < e.b.index, true)
        if (e.phase !== "stay") report.push([live.state.tick, e.sensor, e.phase])
      }
    }
    // Rapier notices a sensor one tick after the shapes meet or part.
        assert.deepEqual(report, [[enters, true, "begin"], [leaves, true, "end"], [lands, false, "begin"]])
    assert.deepEqual(live.state.model, { crossed: true, landed: true })
    assert.ok(Math.abs(live.read(({ air }) => air).rows(inspect)[2]!.pose.y - 0.25) < 0.01)
    const frame = read()
    const { a, b } = frame.contacts[0]!
    const [contact] = frame.manifolds(a, b)
    assert.equal(contact!.normal.y, 1)
    assert.equal(frame.manifolds(b, a)[0]!.normal.y, -1)
    assert.ok(Math.abs(contact!.points[0]!.y) < 0.01)
    assert.ok(contact!.impulse > 0)
    assert.ok(Object.isFrozen(contact!.points[0]))
    assert.deepEqual(frame.manifolds(a, { ...b, generation: 99 }), [])
    const restored = yield* Story.simulate(LandingGame)
    restored.restore(live.checkpoint())
    assert.deepEqual(restored.read(({ air }) => air).resource(landing.frame).manifolds(a, b), [contact])
    // The fact the solver's contact produced carries the tick the ball landed on.
    assert.deepEqual(live.emitted.map(fact => fact.message), [new Landed({ ticks: lands })])
  }).pipe(Effect.provide(layer)))

it.effect.each(engines)("queries normalize directions, apply filters, expose portable refs and keep older frames readable, on $name", ({ layer }) =>
  Effect.gen(function*() {
    const physics = Physics2D.define(zero)
    const game = arena(physics,
      Body.at(Body.fixed({ shape: Shape.box(2, 2), groups: Groups.make(1) }), { x: 3, y: 0 }),
      Body.at(Body.fixed({ shape: Shape.circle(0.5), sensor: true, groups: Groups.make(2) }), { x: 1, y: 0 }),
      Body.at(Body.kinematic({ shape: Shape.capsule(1, 0.25) }), { x: 0, y: 5, vx: 60 })
    )
    const story = yield* Story.simulate(game)
    story.tick()
    const world = story.read(view => view)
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
    const gone = { ...solid.entity, generation: 9 }
    assert.deepEqual(Option.getOrThrow(frame.raycast(origin, east, 10, { exclude: [gone, front.entity, front.entity] })), solid)
    assert.ok(Option.isNone(frame.raycast(origin, east, 10, { exclude: [gone, front.entity, solid.entity] })))
    assert.deepEqual(Option.getOrThrow(frame.raycast(origin, east, 10, { exclude: [] })), front)
    const former = { ...front.entity, generation: 9 }
    assert.deepEqual(Option.getOrThrow(frame.raycast(origin, east, 10, { exclude: [former] })), front)
    for (const exclude of [[former, front.entity], [front.entity, former]]) {
      assert.deepEqual(Option.getOrThrow(frame.raycast(origin, east, 10, { exclude })), solid)
    }
    assert.deepEqual(Option.getOrThrow(frame.raycast(origin, east, 10, { groups: Groups.make(1, 1) })), solid)
    assert.ok(Option.isNone(frame.raycast(origin, east, 0.25)))
    const cast = Option.getOrThrow(frame.castShape(Shape.circle(0.5), origin, east, 4, { sensors: "exclude" }))
    assert.equal(cast.entity.index, 0)
    assert.ok(Math.abs(cast.distance - 1.5) < 0.001)
    assert.ok(Math.abs(cast.point.x - 2) < 0.001)
    assert.deepEqual(frame.overlap(Shape.box(8, 1), origin), [solid.entity, front.entity])
    assert.deepEqual(frame.overlap(Shape.circle(5), origin, { sensors: "only" }), [front.entity])
    assert.deepEqual(frame.overlap(Shape.box(8, 1), origin, { exclude: [front.entity] }), [solid.entity])
    assert.deepEqual(frame.overlap(Shape.box(8, 1), origin, { exclude: [front.entity, solid.entity] }), [])
    assert.ok(Option.isNone(frame.castShape(Shape.circle(0.5), origin, east, 4, { exclude: [front.entity, solid.entity] })))
    assert.deepEqual(frame.point({ x: 1, y: 0 }, { exclude: [solid.entity, front.entity] }), [])
    assert.equal(Option.getOrThrow(world.resolve(solid.entity)), world.rows(inspect)[0]!.entity)
    const atOne = { x: 1, y: 5 }
    const saved = story.checkpoint()
    story.tick()
    assert.deepEqual(story.read(view => view).resource(physics.frame).point(atOne), [])
    assert.deepEqual(frame.point(atOne), [Entity.ref(world.rows(inspect)[2]!.entity)])
    const copy = yield* Story.simulate(game)
    copy.restore(saved)
    assert.deepEqual(copy.read(view => view).resource(physics.frame).point(atOne), frame.point(atOne))
    assert.deepEqual(Option.getOrThrow(copy.read(view => view).resource(physics.frame).raycast(origin, east, 10, { exclude: [front.entity] })), solid)
    copy.tick()
    assert.equal(copy.checkpoint(), story.checkpoint())
    assert.throws(() => frame.raycast(origin, origin, 1), /direction/)
    assert.throws(() => frame.raycast(origin, east, -1), /distance/)
  }).pipe(Effect.provide(layer)))

it.effect.each(engines)("collision masks are mutual and sensor transitions are ordered across substeps, on $name", ({ layer }) =>
  Effect.gen(function*() {
    const physics = Physics2D.define({ ...zero, substeps: 8 })
    const gate = Body.fixed({ shape: Shape.box(0.4, 4), sensor: true, groups: Groups.make(1, 2) })
    const mover = (member: number, filter: number) =>
      Body.kinematic({ shape: Shape.circle(0.25), groups: Groups.make(member, filter) })
    const game = arena(physics,
      Body.at(gate, { x: 0, y: 0 }),
      Body.at(mover(2, 1), { x: -2, y: 0, vx: 240 }),
      Body.at(mover(4, 1), { x: -2, y: 0, vx: 240 }),
      Body.at(mover(2, 4), { x: -2, y: 0, vx: 240 })
    )
    const story = yield* Story.simulate(game)
    story.tick()
    assert.deepEqual(story.emitted, [])
    const contacts = story.read(view => view).resource(physics.frame).contacts
    assert.deepEqual(contacts.map(c => [c.a.index, c.b.index, c.phase]), [[0, 1, "begin"], [0, 1, "end"]])
    assert.ok(contacts[0]!.substep < contacts[1]!.substep)
    story.tick()
    assert.deepEqual(story.read(view => view).resource(physics.frame).contacts, [])
  }).pipe(Effect.provide(layer)))

it.effect.each(engines)("direct component writes reach the solver, impulses last one tick and contacts run afterward, on $name", ({ layer }) =>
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
    const story = yield* Story.simulate(studio(world, world => {
      const box = Body.dynamic({ shape: Shape.box(1, 1), lockRotation: true })
      world.spawn(Body.prefab, Body.at(box, { x: 0, y: 0 }))
      const zone = Body.fixed({ shape: Shape.circle(1), sensor: true })
      world.spawn(Body.prefab, Body.at(zone, { x: 0, y: 0 }))
    }))
    story.tick()
    const value = story.read(view => view).rows(inspect)[0]!
    assert.equal(value.velocity.x, 3)
    assert.equal(value.impulse.x, 0)
    assert.ok(Math.abs(value.pose.x - 0.05) < 0.00001)
    story.tick()
    assert.equal(story.read(view => view).rows(inspect)[0]!.velocity.x, 3)
    story.tick()
    assert.equal(story.read(view => view).rows(inspect)[0]!.pose.x, 4)
    assert.deepEqual(seen, ["begin", "stay", "end"])
  }).pipe(Effect.provide(layer)))

it.effect.each(engines)("despawn, slot reuse and shape changes retire contacts without transferring the old generation, on $name", ({ layer }) =>
  Effect.gen(function*() {
    const physics = Physics2D.define(zero)
    const sensor = Body.fixed({ sensor: true, shape: Shape.circle(1) })
    const unit = Body.dynamic({ shape: Shape.circle(0.2) })
    const at = { x: 0, y: 0 }
    const Yard = Node.simulation(Node.Service<{ readonly Yard: true }>()("Yard", {
      make: Effect.fnUntraced(function*() {
        const yard = yield* World.add("World", World.define(physics), world => {
          world.spawn(Body.prefab, Body.at(sensor, at))
          world.spawn(Body.prefab, Body.at(unit, at))
        })
        const ticks = yield* Node.state(0)
        yield* Node.process(Effect.gen(function*() {
          yield* ticks.update(n => n + 1)
          const tick = yield* ticks.get
          yield* yard.change(world => {
            if (tick === 2) world.despawn(world.rows(inspect)[1]!.entity)
            if (tick === 3) world.spawn(Body.prefab, Body.at(unit, at))
            if (tick === 4) {
              world.set(world.rows(inspect)[1]!.entity, Body.Config, Body.dynamic({ shape: Shape.box(0.2, 0.2) }))
            }
          })
        }))
        return yard.view
      })
    }))
    let story = yield* Story.simulate(Yard)
    const trace: [number, string, number][] = []
    for (let tick = 1; tick <= 5; tick++) {
      story.tick()
      const world = story.read(view => view)
      for (const c of world.resource(physics.frame).contacts) {
        trace.push([tick, c.phase, c.b.generation])
        if (tick === 2) assert.ok(Option.isNone(world.resolve(c.b)))
      }
      const saved = story.checkpoint()
      story = yield* Story.simulate(Yard)
      story.restore(saved)
    }
    assert.deepEqual(trace, [
      [1, "begin", 1], [2, "end", 1], [3, "begin", 2],
      [4, "end", 2], [4, "begin", 2], [5, "stay", 2]
    ])
  }).pipe(Effect.provide(layer)))

it.effect.each(engines)("a failed solver input or later system cannot advance the last published state, on $name", ({ layer }) =>
  Effect.gen(function*() {
    const physics = Physics2D.define(zero)
    const Keys = Input.actions("Physics2d", {
      Bad: Input.button(),
      Fail: Input.button()
    })
    const edit = System.define("Edit", {
      phase: Phase.motion, actions: { Bad: Keys.Bad }, query: Query.make({ write: { impulse: Body.Impulse } })
    }).make(({ rows, seats }) => {
      if (seats.some(seat => seat.input.Bad)) rows.forEach(({ impulse }) => { impulse.y = 1 })
    })
    const fail = System.define("Fail", { phase: Phase.cleanup, actions: { Fail: Keys.Fail } }).make(({ seats }) => {
      if (seats.some(seat => seat.input.Fail)) throw new Error("After physics")
    })
    const world = World.define({ ...physics, systems: [edit, ...physics.systems, fail] })
    const game = studio(world, world => {
      world.spawn(Body.prefab, Body.at(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: 0, vx: 3 }))
      world.spawn(Body.prefab, Body.at(Body.fixed({ shape: Shape.circle(1) }), { x: 10, y: 0 }))
    }, [Keys])
    const start = yield* Story.simulate(game)
    start.tick()
    const saved = start.checkpoint()
    const ahead = yield* Story.simulate(game)
    ahead.restore(saved)
    ahead.tick()
    const expected = ahead.checkpoint()
    for (const action of [Keys.Bad, Keys.Fail]) {
      const story = yield* Story.simulate(game)
      story.restore(saved)
      story.hold(Player.Id.make("0"), action, true)
      assert.throws(() => story.tick(), /Only dynamic|After physics/)
      assert.equal(story.checkpoint(), saved)
      story.hold(Player.Id.make("0"), action, false)
      story.tick()
      assert.equal(story.checkpoint(), expected)
    }
  }).pipe(Effect.provide(layer)))

it.effect.each(engines)("restore rejects corrupted snapshots, incompatible settings and invalid body mappings, on $name", ({ layer, version }) =>
  Effect.gen(function*() {
    const physics = Physics2D.define()
    const spec = Body.at(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: 0 })
    const game = arena(physics, spec)
    const story = yield* Story.simulate(game)
    story.tick()
    const saved = story.checkpoint()
    const json = JSON.parse(saved)
    const frame = framesOf(json)[0]
    assert.equal(frame.solver, version)
    for (const patch of [
      { solver: "old" }, { solver: undefined }, { checksum: -1 }, { bytes: "broken" }, { unexpected: true },
      { links: [] }, { links: [{ ...frame.links[0], body: 99 }] },
      { links: [{ ...frame.links[0], entity: { index: 0, generation: 3 } }] },
      { links: [{ ...frame.links[0], collider: 99 }] }
    ]) {
      framesOf(json)[0] = { ...frame, ...patch }
      assert.throws(() => story.restore(JSON.stringify(json)), Session.InvalidCheckpoint)
    }
    // A frame is empty or whole, and an empty one holds its settings alone.
    const { settings } = frame
    for (const partial of [{ settings, contacts: [] }, { settings, links: [] }, { settings, bytes: "" }, {}]) {
      framesOf(json)[0] = partial
      assert.throws(() => story.restore(JSON.stringify(json)), Session.InvalidCheckpoint)
    }
    const other = yield* Story.simulate(arena(Physics2D.define({ substeps: 3 }), spec))
    assert.throws(() => other.restore(saved), Session.InvalidCheckpoint)
    assert.equal(story.checkpoint(), saved)
  }).pipe(Effect.provide(layer)))

it.effect.each(engines)("scoped solvers are independent and released frames cannot access native resources, on $name", ({ layer }) => Effect.gen(function*() {
  const physics = Physics2D.define()
  const game = arena(physics, Body.at(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: 0 }))
  const play = Effect.gen(function*() {
    const story = yield* Story.simulate(game)
    story.tick()
    const frame = story.read(view => view).resource(physics.frame)
    return { frame, story, save: story.checkpoint() }
  }).pipe(Effect.provide(layer))
  const [a, b] = yield* Effect.all([play, play], { concurrency: 2 })
  assert.equal(a.save, b.save)
  assert.throws(() => a.frame.point({ x: 0, y: 0 }), /scope has closed/)
  assert.throws(() => b.story.tick(), /scope has closed/)
  assert.equal(b.story.checkpoint(), b.save)
  // The next program that is given the layer carries on from the save.
  yield* Effect.gen(function*() {
    const resumed = yield* Session.run(game, { resume: b.save })
    const steady = yield* Session.run(game)
    yield* resumed.tick()
    yield* steady.tick()
    yield* steady.tick()
    assert.equal(resumed.checkpoint(), steady.checkpoint())
  }).pipe(Effect.provide(layer))
}))

/** A solver that says it is another version and counts its steps, over the real one. */
const counted = (layer: EngineLayer, version: string, steps: string[]) =>
  Layer.effect(Physics2D.Engine)(Effect.map(Physics2D.Engine, engine => ({
    version,
    step(...input: Parameters<typeof engine.step>) {
      steps.push(version)
      return { ...engine.step(...input), solver: version }
    },
    restore: engine.restore
  }))).pipe(Layer.provide(layer))

const drop = Physics2D.define()
const Falling = arena(drop,
  Body.at(Body.dynamic({ shape: Shape.circle(0.5) }), { x: 0, y: 5 }))

it.effect.each(engines)("a session keeps the solver of the program that opened it, whichever program ticks it, on $name", ({ layer }) =>
  Effect.gen(function*() {
    const steps: string[] = []
    const play = (version: string) => Effect.gen(function*() {
      const game = yield* Session.run(Falling)
      for (let i = 0; i < 3; i++) {
        yield* game.tick()
        yield* Effect.yieldNow
      }
      return game.checkpoint()
    }).pipe(Effect.provide(counted(layer, version, steps)))
    const saves = yield* Effect.all([play("one"), play("two")], { concurrency: 2 })
    const solverOf = (save: string) => framesOf(JSON.parse(save))[0].solver
    assert.deepEqual(saves.map(solverOf), ["one", "two"])
    assert.deepEqual([...steps].sort(), ["one", "one", "one", "two", "two", "two"])
    assert.notDeepEqual(steps, [...steps].sort(), "the two programs should have run side by side")

    yield* Effect.gen(function*() {
      const game = yield* Session.run(Falling)
      yield* game.tick().pipe(Effect.provide(counted(layer, "inner", steps)))
      assert.equal(solverOf(game.checkpoint()), "outer")
    }).pipe(Effect.provide(counted(layer, "outer", steps)))
  }))

it.effect.each(engines)("a solver of another version refuses a save and a frame it did not write, on $name", ({ layer, version }) => Effect.gen(function*() {
  const refusal = new RegExp(`saved by ${version}, and this program runs next`)
  const { frame, save } = yield* Effect.gen(function*() {
    const story = yield* Story.simulate(Falling)
    story.tick()
    return { frame: story.read(view => view).resource(drop.frame), save: story.checkpoint() }
  }).pipe(Effect.provide(layer))
  yield* Effect.gen(function*() {
    const refused = yield* Effect.flip(Session.run(Falling, { resume: save }))
    assert.ok(refused instanceof Session.InvalidCheckpoint)
    assert.match(refused.message, refusal)
    const story = yield* Story.simulate(studio(World.define(drop), world => world.setResource(drop.frame, frame)))
    assert.throws(() => story.tick(), refusal)
  }).pipe(Effect.provide(counted(layer, "next", [])))
}))

it.effect.each(engines)("two definitions under one layer keep their own gravity, wherever their nodes sit, on $name", ({ layer }) => Effect.gen(function*() {
  const ball = Body.at(Body.dynamic({ shape: Shape.circle(0.5) }), { x: 0, y: 5, vx: 1 })
  const falls = (y: number) =>
    World.add("World", World.define(Physics2D.define({ gravity: { x: 0, y } })), world => void world.spawn(Body.prefab, ball))
  const Earth = Node.Service<{ readonly Earth: true }>()("Earth", {
    make: () => Effect.map(falls(-9.81), held => held.view)
  })
  const Moon = Node.Service<{ readonly Moon: true }>()("Moon", {
    make: () => Effect.map(falls(-1.62), held => held.view)
  })
  const Pair = Node.Service<{ readonly Pair: true }>()("Pair", {
    make: Effect.fnUntraced(function*() {
      return { earth: yield* Earth.add("Earth"), moon: yield* Moon.add("Moon") }
    })
  })
  const both = yield* Story.simulate(Node.simulation(Pair))
  const earth = yield* Story.simulate(Node.simulation(Earth)), moon = yield* Story.simulate(Node.simulation(Moon))
  for (const story of [both, earth, moon]) story.tick(30)
  const rows = [earth.read(view => view).rows(inspect), moon.read(view => view).rows(inspect)] as const
  assert.deepEqual([both.read(pair => pair.earth).rows(inspect), both.read(pair => pair.moon).rows(inspect)], rows)
  const landed = rows.map(([fallen]) => fallen!.pose.y)
  assert.ok(landed[0]! < 4 && landed[1]! > 4.7, `fell to ${landed}`)
}).pipe(Effect.provide(layer)))

it.effect("matches of one game that tick in turn never reload each other, and more than the solver keeps still agree", () =>
  Effect.gen(function*() {
    const game = arena(landing, Body.at(Body.dynamic({ shape: Shape.circle(0.5) }), { x: 0, y: 5, vx: 1 }))
    const play = (count: number) => Effect.gen(function*() {
      const matches = yield* Effect.replicateEffect(Story.simulate(game), count)
      for (let i = 0; i < 5; i++) for (const match of matches) match.tick()
      return new Set(matches.map(match => match.checkpoint()))
    })
    const restore = vi.spyOn(Rapier.World, "fromRaw")
    yield* Effect.addFinalizer(() => Effect.sync(() => restore.mockRestore()))
    const few = yield* play(8)
    assert.equal(restore.mock.calls.length, 0)
    const many = yield* play(40)
    assert.ok(restore.mock.calls.length > 0)
    assert.equal(few.size, 1)
    assert.deepEqual(many, few)
  }).pipe(Effect.provide(Rapier2D.layer)))

it.effect.each(engines)("a world that has not ticked needs no solver, and an untyped program without one is told which, on $name", ({ layer }) =>
  Effect.gen(function*() {
    // What a caller without types can do. The cast is the mistake under test.
    const asked = Story.simulate(Falling)
    const story = yield* asked as Effect.Effect<Effect.Success<typeof asked>>
    const frame = story.read(view => view).resource(drop.frame)
    const at = { x: 0, y: 5 }
    assert.deepEqual(frame.contacts, [])
    assert.deepEqual(frame.point(at), [])
    assert.deepEqual(frame.overlap(Shape.circle(1), at), [])
    assert.ok(Option.isNone(frame.raycast({ x: 0, y: 9 }, { x: 0, y: -1 }, 9)))
    const fresh = story.checkpoint()
    assert.deepEqual(Object.keys(framesOf(JSON.parse(fresh))[0]), ["settings"])
    story.restore(fresh)
    assert.equal(story.checkpoint(), fresh)

    const missing = /Physics2D\.Engine is missing\..*Rapier2D\.layer from "@arcadekit\/rapier\/2d"/
    assert.throws(() => story.tick(), missing)
    assert.equal(story.checkpoint(), fresh)
    const save = yield* Effect.gen(function*() {
      const other = yield* Story.simulate(Falling)
      other.restore(fresh)
      other.tick()
      return other.checkpoint()
    }).pipe(Effect.provide(layer))
    assert.throws(() => story.restore(save), missing)
  }))

it.effect.each(engines)("a page reads a resumed world before its first tick, and shows a damaged one as a refused link, on $name", ({ layer }) =>
  Effect.gen(function*() {
    const source = yield* Story.simulate(Falling)
    source.tick(20)
    const save = source.checkpoint()
    const json = JSON.parse(save)
    const [frame] = framesOf(json)
    const bytes = Buffer.from(frame.bytes, "base64")
    bytes[40]! ^= 1
    framesOf(json)[0] = { ...frame, bytes: bytes.toString("base64") }
    const damaged = JSON.stringify(json)
    const refused = yield* Effect.flip(Session.run(Falling, { resume: damaged }))
    assert.equal(refused._tag, "InvalidCheckpoint")
    assert.match(refused.message, /Corrupt physics data/)

    const { y } = source.read(view => view).rows(inspect)[0]!.pose
    const Page = Node.Service<{ readonly Page: true }>()("Page", {
      make: Effect.fnUntraced(function*() {
        return {
          // Its clock is stopped, so what the page reads is always the frame the save left behind.
          good: yield* Session.add("Good", Falling, { at: Session.here({ resume: save }), frozen: Effect.succeed(true) }),
          bad: yield* Session.add("Bad", Falling, { at: Session.here({ resume: damaged }) })
        }
      })
    })
    const page = yield* Story.run(Browser.node(Page, h => h.main("Falling")))
    yield* page.tick(3)
    const { good, bad } = yield* page.read(shown => shown)
    assert.equal((yield* good.link).status, "live")
    const lost = yield* bad.link
    assert.ok(lost.status === "refused")
    assert.equal(lost.reason, "checkpoint")
    assert.match(lost.detail!, /Corrupt physics data/)
    const there = Option.getOrThrow(yield* good.read(view => view)).resource(drop.frame)
    assert.equal(there.point({ x: 0, y }).length, 1)
    assert.equal(Option.getOrThrow(yield* good.checkpoint), save)
  }).pipe(Effect.scoped, Effect.provide(layer)))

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
    // Only the solver of a world reports a contact, so a world without one, or with the other one, has nobody to hear.
    const hears = (world: Parameters<typeof World.add>[1], contact: Message.Any) => Effect.exit(Effect.suspend(() => Story.simulate(
      Node.simulation(Node.Service<{ readonly Yard: true }>()("Yard", {
        make: () => Effect.map(World.add("World", world), held => { held.heard(contact) })
      })))))
    for (const [world, contact] of [
      [World.define({ components: [] }), Physics2D.Contact], [World.define(landing), Physics3D.Contact]
    ] as const) {
      assert.match(String(yield* hears(world, contact)), /No system of Yard\/World sends Contact/)
    }
  }))

it.effect.each(engines)("a physical contact routes a match after the sensor has updated the node, on $name", ({ name, layer }) =>
  Effect.scoped(Effect.gen(function*() {
    const match = yield* Story.run(DropView).pipe(Effect.provide(Input.layer(PadKeys)))
    yield* match.tick(45)
    assert.equal(yield* match.look(Landing, landing => landing.crossed), true)
    yield* match.tick(15)
    // The page swaps the falling world for the result, so the landing session is no longer there to read.
    assert.equal(yield* match.look(Landing, landing => landing.crossed), undefined)
    assert.equal(yield* match.read(drop => drop.ticks), name === "Rapier" ? 60 : 59)
  })).pipe(Effect.provide([layer, Canvas.layer])))
