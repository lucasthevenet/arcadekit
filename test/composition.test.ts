import { Requests, RunRequested, Start as RequestRun } from "./requests.ts"
import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Cause, Deferred, Effect, Fiber, Schema, Stream } from "effect"
import { Action, Simulation, Session, Policy, Scene, Tick } from "arcadekit"
import { Boost, Finished, Race } from "../examples/race.ts"
import { Continue, Lobby, Pause, PauseRun, Relay, ReturnHome, Start, WindRelay } from "../examples/relay.ts"
import { Rink } from "../examples/rink.ts"

it.effect("parent actions need no events and Race facts remain observable", () =>
  Effect.gen(function*() {
    const match = yield* Session.open(Relay, {})
    const reader = yield* Effect.forkChild(Stream.runCollect(match.events), { startImmediately: true })
    const ticket = yield* match.send(WindRelay, new Start({ runId: "r7" }))
    const frame = yield* match.step()
    assert.equal(frame.frames[0]!.name, "Lobby")
    assert.equal(frame.state.current.name, "Race")
    assert.equal(frame.state.current.state.tick, 0)
    assert.equal((yield* ticket.awaitConfirmed)._tag, "Accepted")
    assert.ok((yield* Effect.flip(match.send(WindRelay, new Start({ runId: "late" }), { instance: 999 }))) instanceof Session.Inactive)
    for (let tick = 1; tick <= 76; tick++) {
      if (tick === 1 || tick === 31) yield* match.send(Race, new Boost())
      yield* match.step()
    }
    const results = yield* match.read(s => s.current)
    assert.equal(results.name, "Results")
    assert.deepEqual(results.state.props, { runId: "r7", ticks: 76 })
    yield* match.send(WindRelay, new ReturnHome())
    const home = (yield* match.step()).state.current
    assert.equal(home.name, "Lobby")
    assert.notEqual(home.id, frame.frames[0]!.id)
    yield* match.stop
    const log = yield* Fiber.join(reader)
    assert.deepEqual(log.map(x => [x.tick, x.name, x.event._tag]), [
      [2, "Race", "Boosted"], [32, "Race", "Boosted"],
      [77, "Race", "Finished"]
    ])
  }), 3000)

it.effect("Pausing keeps the original instance and resuming restores it without an extra tick", () =>
  Effect.gen(function*() {
    const match = yield* Session.open(Relay, {})
    yield* match.send(WindRelay, new Start({ runId: "r" }))
    const race = (yield* match.step()).state.current
    yield* match.send(Race, new Boost())
    yield* match.send(WindRelay, new PauseRun())
    assert.equal(yield* match.read(s => s.current.name), "Race")
    const paused = (yield* match.step()).state
    assert.deepEqual(paused.scenes.map(s => [s.name, s.status]), [["WindRelay", "active"], ["Race", "paused"], ["Pause", "active"]])
    assert.ok((yield* Effect.flip(match.send(Race, new Boost()))) instanceof Session.Inactive)
    for (let i = 0; i < 12; i++) yield* match.step()
    yield* match.send(WindRelay, new Continue())
    const resumed = (yield* match.step()).state.current
    assert.equal(resumed.id, race.id)
    assert.equal(resumed.state, paused.scenes[1]!.state)
    assert.equal(resumed.state.tick, 1)
    const active = (yield* match.step()).state.current
    assert.equal(active.name, "Race")
    assert.equal(active.state.model.distance, 14)
  }), 3000)

const Mode = Schema.Literals(["solo", "split", "hidden", "covered", "focused", "overlay"])
class Select extends Action.make("Select", { input: { mode: Mode } }) {}
const Layers = Scene.define({
  name: "Layers", model: Mode, actions: [Select],
  children: ({ model }) => ({
    lobby: Scene.child(Lobby, { props: {}, status: model === "covered" ? "sleeping" : model === "focused" ? "paused" : "active" }),
    rink: model !== "solo" && model !== "overlay" && Scene.child(Rink, {
      props: {}, status: model === "hidden" || model === "covered" ? "sleeping" : "active"
    }),
    pause: (model === "covered" || model === "overlay") && Scene.child(Pause, { props: {} })
  })
}).logic({
  init: () => "solo",
  update: { Select: ($, { mode }) => $.set(mode) }
})

it.effect("parallel scenes sample their own controls and preserve local visibility across overlays", () =>
  Effect.gen(function*() {
    const match = yield* Session.open(Layers, {})
    const select = (mode: typeof Mode.Type) => Effect.andThen(match.send(Layers, new Select({ mode })), match.step())
    yield* select("split")
    const first = yield* match.step({ Rink: { steer: 1 } })
    assert.equal(first.frames.length, 3)
    assert.deepEqual(first.state.scenes[2]!.state.model, { x: 162 })
    yield* select("hidden")
    const covered = (yield* select("covered")).state
    assert.deepEqual(covered.scenes.map(s => s.status), ["active", "sleeping", "sleeping", "active"])
    assert.deepEqual((yield* select("hidden")).state.scenes.map(s => s.status), ["active", "active", "sleeping"])
    const split = (yield* select("split")).state
    assert.equal(split.current.id, first.state.current.id)
    yield* select("focused")
    assert.deepEqual((yield* match.step()).frames.map(s => s.name), ["Rink", "Layers"])
    assert.equal((yield* select("solo")).state.scenes.length, 2)
    yield* select("overlay")
    assert.equal((yield* match.step()).frames.length, 3)
  }), 3000)

it.effect("match-owned policies continue after their source has exited", () =>
  Effect.gen(function*() {
    const gate = yield* Deferred.make<void>()
    const result = yield* Deferred.make<number>()
    const submit = Policy.on(Race, Finished).make(({ event }) => Effect.gen(function*() {
      yield* Deferred.await(gate)
      yield* Deferred.succeed(result, event.ticks)
    }))
    const match = yield* Session.open(Relay.pipe(Simulation.withPolicy(submit)), {})
    yield* match.send(WindRelay, new Start({ runId: "ranked" }))
    for (let t = 0; t < 101; t++) yield* match.step()
    assert.equal(yield* match.read(s => s.current.name), "Results")
    yield* Deferred.succeed(gate, undefined)
    assert.equal(yield* Deferred.await(result), 100)
  }), 3000)

it.effect("a failure in one sibling commits no tickets, events or policies from another", () =>
  Effect.gen(function*() {
    const broken = Scene.define({ name: "Broken", clock: Tick.fixed(60), model: Schema.Struct({}) })
      .logic({ init: () => ({}), step: () => { throw new Error("broken") } })
    let published = false
    const policy = Policy.on(Requests, RunRequested).make(() => Effect.sync(() => { published = true }))
    const game = Simulation.fromScene(Scene.define({
      name: "Atomic",
      children: () => ({ requests: Scene.child(Requests, { props: {} }), broken: Scene.child(broken, { props: {} }) })
    }).logic({})).pipe(Simulation.withPolicy(policy))
    const match = yield* Session.open(game, {})
    const events = yield* Effect.forkChild(Stream.runCollect(match.events), { startImmediately: true })
    const prior = yield* match.checkpoint
    const ticket = yield* match.send(Requests, new RequestRun({ runId: "a" }))
    const failed = yield* Effect.flip(match.step())
    assert.ok(failed instanceof Simulation.TickFailed)
    assert.equal(failed.tick, 1)
    assert.equal(yield* Effect.flip(match.awaitExit), failed)
    assert.ok((yield* Effect.flip(ticket.awaitConfirmed)) instanceof Session.Closed)
    assert.deepEqual(yield* Fiber.join(events), [])
    assert.equal(published, false)
    assert.equal(yield* match.checkpoint, prior)
  }), 3000)

it.effect("invalid topology and duplicate names fail at entry", () =>
  Effect.gen(function*() {
    const slow = Scene.define({ name: "Slow", model: Schema.Struct({}), clock: Tick.fixed(30) }).logic({ init: () => ({}) })
    const duplicate = Scene.define({ name: "Lobby", children: () => ({ lobby: Scene.child(Lobby, { props: {} }) }) }).logic({})
    const badClock = Scene.define({ name: "Root", children: () => ({ slow: Scene.child(slow, { props: {} }) }) }).logic({})
    const a = yield* Effect.exit(Session.open(duplicate, {}))
    const b = yield* Effect.exit(Session.open(badClock, {}))
    assert.ok(a._tag === "Failure" && /Duplicate scene/.test(String(Cause.squash(a.cause))))
    assert.ok(b._tag === "Failure" && /Conflicting child clock/.test(String(Cause.squash(b.cause))))
  }))
