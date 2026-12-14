import { strict as assert } from "node:assert"
import { test } from "node:test"
import { Deferred, Effect, Fiber, Schema, type Scope, Stream } from "effect"
import { Game, Policy, Scene, Tick } from "arcadekit"
import { Boost, Race } from "../examples/race.ts"
import { Continue, Lobby, Pause, Relay, Results, RunRequested, Start } from "../examples/relay.ts"
import { Rink } from "../examples/rink.ts"

const run = <E>(program: Effect.Effect<void, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(program).pipe(Effect.timeout("4 seconds")))

test("a restored stack and uninterrupted play agree across nested covers, parallel scenes and new instances", () =>
  run(Effect.gen(function*() {
    const Dice = Scene.define({
      name: "Dice", clock: Tick.fixed(60), model: Schema.Struct({ roll: Schema.NumberFromString })
    }).logic({
      init: $ => ({ roll: $.random() }),
      step: $ => $.set({ roll: $.random() })
    })
    const game = Game.make({ name: "Layers", initial: Dice, scenes: [Dice, Rink, Race, Pause, Lobby] })
    const live = yield* Game.open(game, {}, { seed: 0xfeed })
    for (const move of [
      Scene.parallel(Rink, {}), Scene.pause(Dice), Scene.push(Race, { runId: "r" }),
      Scene.push(Pause, {}, { below: "sleep" }), Scene.parallel(Lobby, {}), Scene.stop(Lobby)
    ]) {
      yield* live.transition(move)
      yield* live.step({ Rink: { steer: 1 } })
    }
    const saved = yield* live.checkpoint
    const copy = yield* Game.restore(game, saved)
    assert.equal(yield* copy.checkpoint, saved)
    const statuses = copy.read(s => s.scenes.map(v => v.status))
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
      if (b.key === 10) assert.equal(replay.state.current.id, 6)
    }
    assert.deepEqual(yield* copy.read(s => s.current.state), Dice.initial({}, { seed: 0xfeed }))
  })))

test("checkpoints keep the committed tick, exclude pending work and never replay confirmed policies", () =>
  run(Effect.gen(function*() {
    const delivered = yield* Deferred.make<void>()
    const confirmations: Policy.Confirmation[] = []
    const game = Game.make({ name: "Pending", initial: Lobby, scenes: [Lobby, Race, Pause] }).pipe(
      Game.withPreparation(Scene.resources(Race, () => Effect.never)),
      Game.withPolicy(Policy.on(Lobby, RunRequested).make(({ confirmation }) => Effect.gen(function*() {
        confirmations.push(confirmation)
        yield* Deferred.succeed(delivered, undefined)
      })))
    )
    const match = yield* Game.open(game, {})
    yield* match.send(Lobby, new Start({ runId: "old" }))
    yield* match.step()
    yield* Deferred.await(delivered)
    const pending = yield* match.transition(Scene.push(Race, { runId: "loading" }))
    const queued = yield* match.send(Lobby, new Start({ runId: "pending" }))
    const restored = yield* Game.restore(game, yield* match.checkpoint)
    yield* match.stop
    assert.ok((yield* Effect.flip(queued.awaitConfirmed)) instanceof Game.Closed)
    assert.ok((yield* Effect.flip(pending.awaitCommitted)) instanceof Game.Closed)
    assert.equal(yield* restored.read(s => s.pending), undefined)
    const events = yield* Effect.forkChild(Stream.runCollect(restored.events), { startImmediately: true })
    assert.deepEqual((yield* restored.step()).frames[0]!.frame.receipts, [])
    yield* restored.send(Lobby, new Start({ runId: "new" }))
    const next = yield* restored.transition(Scene.push(Pause, {}))
    assert.equal(next.key, pending.key + 1)
    assert.equal((yield* restored.step()).state.current.id, 3)
    while (confirmations.length < 2) yield* Effect.yieldNow
    yield* restored.stop
    assert.deepEqual(confirmations, [{ instance: 1, tick: 1, index: 0 }, { instance: 1, tick: 3, index: 0 }])
    assert.deepEqual((yield* Fiber.join(events)).map(e => [e.tick, e.event._tag]), [[3, "RunRequested"]])
  })))

test("a single-scene session restores its props, clock and state with a new input queue", () =>
  run(Effect.gen(function*() {
    const game = Game.fromScene(Race)
    const live = yield* Game.open(game, { runId: "saved" }, { seed: 42 })
    yield* live.send(new Boost())
    yield* live.step()
    const json = yield* live.checkpoint
    const copy = yield* Game.restore(game, json, { inputCapacity: 1 })
    assert.equal(yield* copy.checkpoint, json)
    yield* copy.send(new Boost())
    assert.ok((yield* Effect.flip(copy.send(new Boost()))) instanceof Game.InputFull)
    yield* live.send(new Boost())
    assert.deepEqual(yield* copy.step(), yield* live.step())
    assert.ok((yield* Effect.flip(Game.restore(Relay, json))) instanceof Game.InvalidCheckpoint)
    assert.ok((yield* Effect.flip(Game.restore(Game.fromScene(Rink), json))) instanceof Scene.InvalidCheckpoint)
  })))

test("all members validate before leasing resources and a failed restore unwinds every owner", () =>
  run(Effect.gen(function*() {
    const match = yield* Game.open(Relay, {})
    yield* match.send(Lobby, new Start({ runId: "one" }))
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
      Game.withPreparation(Scene.resources(Race, (state, id) => {
        assert.equal(state.tick, 1)
        assert.equal(state.props.runId, "one")
        return acquire(id)
      })),
      Game.withPreparation(Scene.resources(Pause, (_, id) => Effect.andThen(acquire(id), Effect.fail("offline" as const))))
    )
    const data = JSON.parse(saved)
    const [base, top] = data.layers
    const [menu] = top.members
    for (const patch of [
      { format: 2 }, { game: "wrong" }, { version: 2 }, { initial: "Race" }, { scenes: data.scenes.slice(1) },
      { layers: [] }, { layers: [base, base] }, { tick: 0 }, { lastId: 2 }, { lastKey: 0 }, { seed: -1 },
      { tick: Number.MAX_SAFE_INTEGER + 1 }, { typo: true }, { layers: [base, { ...top, below: "hidden" }] },
      ...[{ id: 2 }, { name: "missing" }, { status: "hidden" }, { checkpoint: "bad" },
        { checkpoint: Lobby.checkpoint(Lobby.initial({})) }, { checkpoint: JSON.stringify({
          ...JSON.parse(menu.checkpoint), version: 3
        }) }].map(fields => ({ layers: [base, { ...top, members: [{ ...menu, ...fields }] }] }))
    ]) {
      assert.ok((yield* Effect.flip(Game.restore(game, JSON.stringify({ ...data, ...patch })))) instanceof Game.InvalidCheckpoint)
    }
    assert.ok((yield* Effect.flip(Game.restore(game, "{"))) instanceof Game.InvalidCheckpoint)
    assert.deepEqual(log, [])
    assert.equal(yield* Effect.flip(Game.restore(game, saved)), "offline")
    assert.deepEqual(log, ["open 2", "open 3", "close 3", "close 2"])
    assert.throws(() => Game.make({ ...Relay.definition, version: 0 }), /version/)
    const upgraded = Game.make({ ...Relay.definition, version: 2 })
    assert.ok((yield* Effect.flip(Game.restore(upgraded, saved))) instanceof Game.InvalidCheckpoint)
  })))

test("interrupting restore releases even a suspended resource acquisition", () =>
  run(Effect.gen(function*() {
    const match = yield* Game.open(Relay, {})
    const saved = yield* match.checkpoint
    const ready = yield* Deferred.make<void>()
    let closed = 0
    const game = Relay.pipe(Game.withPreparation(Scene.resources(Lobby, () => Effect.gen(function*() {
      yield* Effect.addFinalizer(() => Effect.sync(() => { closed++ }))
      yield* Deferred.succeed(ready, undefined)
      yield* Effect.never
    }))))
    const pending = yield* Effect.forkChild(Game.restore(game, saved))
    yield* Deferred.await(ready)
    yield* Fiber.interrupt(pending)
    assert.equal(closed, 1)
  })))

test("the saved pause menu still routes through to the same results as uninterrupted play", () =>
  run(Effect.gen(function*() {
    const match = yield* Game.open(Relay, {})
    yield* match.send(Lobby, new Start({ runId: "relay" }))
    yield* match.step()
    yield* match.send(Race, new Boost())
    yield* match.transition(Scene.push(Pause, {}))
    yield* match.step()
    const saved = yield* match.checkpoint
    yield* match.stop
    const copy = yield* Game.restore(Relay, saved)
    assert.ok((yield* Effect.flip(copy.send(Race, new Boost()))) instanceof Game.Inactive)
    yield* copy.send(Pause, new Continue())
    yield* copy.step()
    for (let i = 2; i <= 76; i++) {
      if (i === 31) yield* copy.send(Race, new Boost())
      yield* copy.step()
    }
    assert.equal(yield* copy.read(s => s.current.scene), Results)
    assert.deepEqual(yield* copy.read(s => s.current.state.props), { runId: "relay", ticks: 76 })
  })))
