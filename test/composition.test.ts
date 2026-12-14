import { strict as assert } from "node:assert"
import { test } from "node:test"
import { Deferred, Effect, Fiber, Schema, type Scope, Stream } from "effect"
import { Game, Policy, Route, Scene, Tick } from "arcadekit"
import { Boost, Finished, Race } from "../examples/race.ts"
import { Continue, Lobby, Pause, Relay, Results, ReturnHome, RunRequested, Start } from "../examples/relay.ts"
import { Rink } from "../examples/rink.ts"

const run = <E>(program: Effect.Effect<void, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(program).pipe(Effect.timeout("3 seconds")))

test("routes use the final state and confirm source tickets before replacing a scene", () =>
  run(Effect.gen(function*() {
    const match = yield* Game.open(Relay, {})
    const reader = yield* Effect.forkChild(Stream.runCollect(match.events), { startImmediately: true })
    const ticket = yield* match.send(Lobby, new Start({ runId: "r7" }))
    const frame = yield* match.step()
    assert.equal(frame.frames[0]!.name, "Lobby")
    assert.equal(frame.state.current.name, "Race")
    assert.equal(frame.state.current.state.tick, 0)
    assert.equal((yield* ticket.awaitConfirmed)._tag, "Accepted")
    assert.ok((yield* Effect.flip(match.send(Lobby, new Start({ runId: "late" })))) instanceof Game.Inactive)
    for (let tick = 1; tick <= 76; tick++) {
      if (tick === 1 || tick === 31) yield* match.send(Race, new Boost())
      yield* match.step()
    }
    const results = yield* match.read(s => s.current)
    assert.equal(results.name, "Results")
    assert.deepEqual(results.state.props, { runId: "r7", ticks: 76 })
    yield* match.send(Results, new ReturnHome())
    const home = (yield* match.step()).state.current
    assert.equal(home.name, "Lobby")
    assert.notEqual(home.id, frame.frames[0]!.id)
    yield* match.stop
    const log = yield* Fiber.join(reader)
    assert.deepEqual(log.map(x => [x.tick, x.name, x.event._tag]), [
      [1, "Lobby", "RunRequested"], [2, "Race", "Boosted"], [32, "Race", "Boosted"],
      [77, "Race", "Finished"], [78, "Results", "Returned"]
    ])
  })))

test("push keeps the original instance, freezes gameplay and pop restores it without an extra tick", () =>
  run(Effect.gen(function*() {
    const match = yield* Game.open(Relay, {})
    yield* match.transition(Scene.replace(Race, { runId: "r" }))
    const race = (yield* match.step()).state.current
    yield* match.send(Race, new Boost())
    const push = yield* match.transition(Scene.push(Pause, {}))
    yield* push.awaitReady
    assert.equal(yield* match.read(s => s.current.name), "Race")
    const paused = (yield* match.step()).state
    yield* push.awaitCommitted
    assert.deepEqual(paused.scenes.map(s => [s.name, s.status]), [["Race", "paused"], ["Pause", "active"]])
    assert.ok((yield* Effect.flip(match.send(Race, new Boost()))) instanceof Game.Inactive)
    for (let i = 0; i < 12; i++) yield* match.step()
    yield* match.send(Pause, new Continue())
    const resumed = (yield* match.step()).state.current
    assert.equal(resumed.id, race.id)
    assert.equal(resumed.state, paused.scenes[0]!.state)
    assert.equal(resumed.state.tick, 1)
    const active = (yield* match.step()).state.current
    assert.equal(active.name, "Race")
    assert.equal(active.state.model.distance, 14)
  })))

const Layers = Game.make({ name: "Layers", initial: Lobby, scenes: [Lobby, Rink, Pause, Race] })

test("parallel scenes sample their own controls and preserve local visibility across overlays", () =>
  run(Effect.gen(function*() {
    const match = yield* Game.open(Layers, {})
    yield* match.transition(Scene.parallel(Rink, {}))
    yield* match.step()
    const first = yield* match.step({ Rink: { steer: 1 } })
    assert.equal(first.frames.length, 2)
    assert.deepEqual(first.state.scenes[1]!.state.model, { x: 162 })
    yield* match.transition(Scene.sleep(Rink))
    yield* match.step()
    yield* match.transition(Scene.push(Pause, {}, { below: "sleep" }))
    const covered = (yield* match.step()).state
    assert.deepEqual(covered.scenes.map(s => s.status), ["sleeping", "sleeping", "active"])
    yield* match.transition(Scene.pop())
    assert.deepEqual((yield* match.step()).state.scenes.map(s => s.status), ["active", "sleeping"])
    yield* match.transition(Scene.resume(Rink))
    yield* match.step()
    yield* match.transition(Scene.pause(Lobby))
    yield* match.step()
    assert.deepEqual((yield* match.step()).frames.map(s => s.name), ["Rink"])
    yield* match.transition(Scene.stop(Rink))
    assert.equal((yield* match.step()).state.scenes.length, 1)
    yield* match.transition(Scene.resume(Lobby))
    yield* match.step()
    yield* match.transition(Scene.push(Pause, {}, { below: "continue" }))
    yield* match.step()
    assert.equal((yield* match.step()).frames.length, 2)
  })))

test("match-owned policies continue after their source has exited", () =>
  run(Effect.gen(function*() {
    const gate = yield* Deferred.make<void>()
    const result = yield* Deferred.make<number>()
    const submit = Policy.on(Race, Finished).make(({ event }) => Effect.gen(function*() {
      yield* Deferred.await(gate)
      yield* Deferred.succeed(result, event.ticks)
    }))
    const match = yield* Game.open(Relay.pipe(Game.withPolicy(submit)), {})
    yield* match.send(Lobby, new Start({ runId: "ranked" }))
    for (let t = 0; t < 101; t++) yield* match.step()
    assert.equal(yield* match.read(s => s.current.name), "Results")
    yield* Deferred.succeed(gate, undefined)
    assert.equal(yield* Deferred.await(result), 100)
  })))

test("a failure in one sibling commits no tickets, events or policies from another", () =>
  run(Effect.gen(function*() {
    const broken = Scene.define({ name: "Broken", clock: Tick.fixed(60), model: Schema.Struct({}) })
      .logic({ init: () => ({}), step: () => { throw new Error("broken") } })
    let published = false
    const policy = Policy.on(Lobby, RunRequested).make(() => Effect.sync(() => { published = true }))
    const game = Game.make({ name: "Atomic", initial: Lobby, scenes: [Lobby, broken] }).pipe(Game.withPolicy(policy))
    const match = yield* Game.open(game, {})
    yield* match.transition(Scene.parallel(broken, {}))
    yield* match.step()
    const events = yield* Effect.forkChild(Stream.runCollect(match.events), { startImmediately: true })
    const prior = yield* match.checkpoint
    const ticket = yield* match.send(Lobby, new Start({ runId: "a" }))
    const failed = yield* Effect.flip(match.step())
    assert.ok(failed instanceof Game.TickFailed)
    assert.equal(failed.tick, 2)
    assert.equal(yield* Effect.flip(match.awaitExit), failed)
    assert.ok((yield* Effect.flip(ticket.awaitConfirmed)) instanceof Game.Closed)
    assert.deepEqual(yield* Fiber.join(events), [])
    assert.equal(published, false)
    assert.equal(yield* match.checkpoint, prior)
  })))

test("invalid topology and duplicate routes fail early", () => {
  assert.throws(() => Game.make({ name: "a", initial: Lobby, scenes: [Lobby, Lobby] }), /Duplicate scene/)
  const slow = Scene.define({ name: "Slow", model: Schema.Struct({}), clock: Tick.fixed(30) }).logic({ init: () => ({}) })
  assert.throws(() => Game.make({ name: "a", initial: Lobby, scenes: [Lobby, slow] }), /tick rate/)
  const r = Route.on(Lobby, RunRequested, () => Scene.pop())
  assert.throws(() => Game.make({ name: "a", initial: Lobby, scenes: [Lobby], routes: [r, r] }), /Duplicate route/)
})
