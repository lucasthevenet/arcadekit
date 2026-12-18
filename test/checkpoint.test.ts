import { Requests, RunRequested, Start as RequestRun } from "./requests.ts"
import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Deferred, Effect, Fiber, Schema, Stream } from "effect"
import { Simulation, Session, Policy, Scene, Tick } from "arcadekit"
import { Boost, Race } from "../examples/race.ts"
import { Continue, Lobby, Pause, Relay, Results, Start, WindRelay } from "../examples/relay.ts"
import { Rink } from "../examples/rink.ts"

it.effect("a restored stack and uninterrupted play agree across nested covers, parallel scenes and new instances", () =>
  Effect.gen(function*() {
    const Dice = Scene.define({
      name: "Dice", clock: Tick.fixed(60), model: Schema.Struct({ roll: Schema.NumberFromString })
    }).logic({
      init: $ => ({ roll: $.random() }),
      step: $ => $.set({ roll: $.random() })
    })
    const game = Simulation.fromScene(Scene.define({ name: "Layers" }).logic({
      initial: Scene.child(Dice, { props: {} }), children: [Rink, Race, Pause, Lobby]
    }))
    const live = yield* Session.open(game, {}, { seed: 0xfeed })
    for (const move of [
      Scene.parallel(Rink, {}), Scene.pause(Dice), Scene.push(Race, { runId: "r" }),
      Scene.push(Pause, {}, { below: "sleep" }), Scene.parallel(Lobby, {}), Scene.stop(Lobby)
    ]) {
      yield* live.transition(move)
      yield* live.step({ Rink: { steer: 1 } })
    }
    const saved = yield* live.checkpoint
    const copy = yield* Session.restore(game, saved)
    assert.equal(yield* copy.checkpoint, saved)
    const statuses = copy.read(s => s.scenes.filter(v => v.parentId).map(v => v.status))
    assert.deepEqual(yield* statuses, ["sleeping", "sleeping", "sleeping", "active"])
    for (const move of [
      Scene.pop(), Scene.pop(), Scene.resume(Dice), Scene.push(Lobby, {}, { below: "continue" }),
      Scene.pop(), Scene.replace(Dice, {})
    ]) {
      const a = yield* live.transition(move)
      const b = yield* copy.transition(move)
      assert.equal(b.key, a.key)
      const next = yield* live.step({ Rink: { steer: -1 } })
      const replay = yield* copy.step({ Rink: { steer: -1 } })
      assert.deepEqual(replay, next)
      assert.equal(yield* copy.checkpoint, yield* live.checkpoint)
      if (b.key === 7) assert.deepEqual(yield* statuses, ["paused", "paused", "active"])
      if (b.key === 8) assert.deepEqual(yield* statuses, ["paused", "active"])
      if (b.key === 10) assert.equal(replay.state.current.id, 7)
    }
    assert.deepEqual(yield* copy.read(s => s.current.state), Dice.initial({}, { seed: 0xfeed }))
  }), 4000)

it.effect("checkpoints keep the committed tick, exclude pending work and never replay confirmed policies", () =>
  Effect.gen(function*() {
    const delivered = yield* Deferred.make<void>()
    const confirmations: Policy.Confirmation[] = []
    const game = Simulation.fromScene(Scene.define({ name: "Pending" }).logic({
      initial: Scene.child(Requests, { props: {} }), children: [Race, Pause]
    })).pipe(
      Simulation.withPreparation(Scene.resources(Race, () => Effect.never)),
      Simulation.withPolicy(Policy.on(Requests, RunRequested).make(({ confirmation }) => Effect.gen(function*() {
        confirmations.push(confirmation)
        yield* Deferred.succeed(delivered, undefined)
      })))
    )
    const match = yield* Session.open(game, {})
    yield* match.send(Requests, new RequestRun({ runId: "old" }))
    yield* match.step()
    yield* Deferred.await(delivered)
    const pending = yield* match.transition(Scene.push(Race, { runId: "loading" }))
    const queued = yield* match.send(Requests, new RequestRun({ runId: "pending" }))
    const restored = yield* Session.restore(game, yield* match.checkpoint)
    yield* match.stop
    assert.ok((yield* Effect.flip(queued.awaitConfirmed)) instanceof Session.Closed)
    assert.ok((yield* Effect.flip(pending.awaitCommitted)) instanceof Session.Closed)
    assert.equal(yield* restored.read(s => s.pending), undefined)
    const events = yield* Effect.forkChild(Stream.runCollect(restored.events), { startImmediately: true })
    assert.deepEqual((yield* restored.step()).frames[0]!.frame.receipts, [])
    yield* restored.send(Requests, new RequestRun({ runId: "new" }))
    const next = yield* restored.transition(Scene.push(Pause, {}))
    assert.equal(next.key, pending.key + 1)
    assert.equal((yield* restored.step()).state.current.id, 4)
    while (confirmations.length < 2) yield* Effect.yieldNow
    yield* restored.stop
    assert.deepEqual(confirmations, [{ instance: 2, tick: 1, index: 0 }, { instance: 2, tick: 3, index: 0 }])
    assert.deepEqual((yield* Fiber.join(events)).map(e => [e.tick, e.event._tag]), [[3, "RunRequested"]])
  }), 4000)

it.effect("a single-scene session restores its props, clock and state with a new input queue", () =>
  Effect.gen(function*() {
    const game = Simulation.fromScene(Race)
    const live = yield* Session.open(game, { runId: "saved" }, { seed: 42 })
    yield* live.send(new Boost())
    yield* live.step()
    const json = yield* live.checkpoint
    const copy = yield* Session.restore(game, json, { inputCapacity: 1 })
    assert.equal(yield* copy.checkpoint, json)
    yield* copy.send(new Boost())
    assert.ok((yield* Effect.flip(copy.send(new Boost()))) instanceof Session.InputFull)
    yield* live.send(new Boost())
    assert.deepEqual(yield* copy.step(), yield* live.step())
    assert.ok((yield* Effect.flip(Session.restore(Relay, json))) instanceof Session.InvalidCheckpoint)
    assert.ok((yield* Effect.flip(Session.restore(Simulation.fromScene(Rink), json))) instanceof Scene.InvalidCheckpoint)
  }), 4000)

it.effect("all members validate before leasing resources and a failed restore unwinds every owner", () =>
  Effect.gen(function*() {
    const match = yield* Session.open(Relay, {})
    yield* match.send(WindRelay, new Start({ runId: "one" }))
    yield* match.step()
    yield* match.transition(Scene.push(Pause, {}))
    yield* match.step()
    const saved = yield* match.checkpoint
    yield* match.stop

    const log: string[] = []
    const acquire = (id: number) => Effect.acquireRelease(
      Effect.sync(() => { log.push("open " + id) }),
      () => Effect.sync(() => { log.push("close " + id) })
    )
    const game = Relay.pipe(
      Simulation.withPreparation(Scene.resources(Race, (state, id) => {
        assert.equal(state.tick, 1)
        assert.equal(state.props.runId, "one")
        return acquire(id)
      })),
      Simulation.withPreparation(Scene.resources(Pause, (_, id) => Effect.andThen(acquire(id), Effect.fail("offline" as const))))
    )
    const data = JSON.parse(saved)
    const [root, base, top] = data.layers
    const [menu] = top.members
    for (const patch of [
      { format: 1 }, { game: "wrong" }, { version: 2 }, { initial: "Race" }, { scenes: data.scenes.slice(1) },
      { layers: [] }, { layers: [base, base] }, { tick: 0 }, { lastId: 2 }, { lastKey: -1 }, { seed: -1 },
      { tick: Number.MAX_SAFE_INTEGER + 1 }, { typo: true }, { layers: [root, base, { ...top, below: "hidden" }] },
      ...[{ id: 3 }, { name: "missing" }, { status: "hidden" }, { checkpoint: "bad" },
        { checkpoint: Lobby.checkpoint(Lobby.initial({})) }, { checkpoint: JSON.stringify({
          ...JSON.parse(menu.checkpoint), version: 3
        }) }].map(fields => ({ layers: [root, base, { ...top, members: [{ ...menu, ...fields }] }] }))
    ]) {
      assert.ok((yield* Effect.flip(Session.restore(game, JSON.stringify({ ...data, ...patch })))) instanceof Session.InvalidCheckpoint)
    }
    assert.ok((yield* Effect.flip(Session.restore(game, "{"))) instanceof Session.InvalidCheckpoint)
    assert.deepEqual(log, [])
    assert.equal(yield* Effect.flip(Session.restore(game, saved)), "offline")
    assert.deepEqual(log, ["open 3", "open 4", "close 4", "close 3"])
    assert.throws(() => Scene.define({ name: "WindRelay", version: 0 }).logic({}), /version/)
    const upgraded = Scene.define({ name: "WindRelay", version: 2 }).logic({
      initial: Scene.child(Lobby, { props: {} }), children: WindRelay.tree.children
    })
    assert.ok((yield* Effect.flip(Session.restore(upgraded, saved))) instanceof Session.InvalidCheckpoint)
  }), 4000)

it.effect("interrupting restore releases even a suspended resource acquisition", () =>
  Effect.gen(function*() {
    const match = yield* Session.open(Relay, {})
    const saved = yield* match.checkpoint
    const ready = yield* Deferred.make<void>()
    let closed = 0
    const game = Relay.pipe(Simulation.withPreparation(Scene.resources(Lobby, () => Effect.gen(function*() {
      yield* Effect.addFinalizer(() => Effect.sync(() => { closed++ }))
      yield* Deferred.succeed(ready, undefined)
      yield* Effect.never
    }))))
    const pending = yield* Effect.forkChild(Session.restore(game, saved))
    yield* Deferred.await(ready)
    yield* Fiber.interrupt(pending)
    assert.equal(closed, 1)
  }), 4000)

it.effect("the saved pause menu still routes through to the same results as uninterrupted play", () =>
  Effect.gen(function*() {
    const match = yield* Session.open(Relay, {})
    yield* match.send(WindRelay, new Start({ runId: "relay" }))
    yield* match.step()
    yield* match.send(Race, new Boost())
    yield* match.transition(Scene.push(Pause, {}))
    yield* match.step()
    const saved = yield* match.checkpoint
    yield* match.stop
    const copy = yield* Session.restore(Relay, saved)
    assert.ok((yield* Effect.flip(copy.send(Race, new Boost()))) instanceof Session.Inactive)
    yield* copy.send(WindRelay, new Continue())
    yield* copy.step()
    for (let i = 2; i <= 76; i++) {
      if (i === 31) yield* copy.send(Race, new Boost())
      yield* copy.step()
    }
    assert.equal(yield* copy.read(s => s.current.scene), Results)
    assert.deepEqual(yield* copy.read(s => s.current.state.props), { runId: "relay", ticks: 76 })
  }), 4000)
