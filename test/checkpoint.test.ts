import { Requests, RunRequested, Start as RequestRun } from "./requests.ts"
import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Deferred, Effect, Fiber, Schema, Stream } from "effect"
import { Message, Session, Policy, Scene, Tick } from "arcadekit"
import { Boost, Race } from "../examples/race/race.ts"
import { Continue, Lobby, Pause, PauseRun, Results, Start, WindRelay } from "../examples/relay/relay.ts"
import { Rink } from "../examples/rink/rink.ts"

it.effect("a restored tree and uninterrupted play agree across nested covers, parallel scenes and new instances", () =>
  Effect.gen(function*() {
    const Dice = Scene.define({
      name: "Dice", clock: Tick.fixed(60), model: Schema.Struct({ roll: Schema.NumberFromString })
    }).logic({
      init: $ => ({ roll: $.random() }),
      step: $ => $.set({ roll: $.random() })
    })
    const Mode = Schema.Literals(["split", "racing", "paused", "lobby", "restart"])
    class Select extends Message.make("Select", { input: { mode: Mode } }) {}
    const Root = Scene.define({
      name: "Layers", model: Mode, messages: [Select],
      children: ({ model }) => ({
        dice: Scene.child(Dice, { props: {}, key: model === "restart" ? "next" : "first",
          status: model === "paused" ? "sleeping" : model === "racing" ? "paused" : "active" }),
        rink: model !== "restart" && Scene.child(Rink, {
          props: {}, status: model === "paused" ? "sleeping" : model === "racing" ? "paused" : "active"
        }),
        race: (model === "paused" || model === "racing") && Scene.child(Race, {
          props: { runId: "r" }, status: model === "paused" ? "sleeping" : "active"
        }),
        pause: model === "paused" && Scene.child(Pause, { props: {} }),
        lobby: model === "lobby" && Scene.child(Lobby, { props: {} })
      })
    }).logic({ init: () => "split", update: { Select: ($, { mode }) => $.set(mode) } })
    const live = yield* Session.open(Root, {}, { seed: 0xfeed })
    for (const mode of ["racing", "paused"] as const) {
      yield* live.send(Root, new Select({ mode }))
      yield* live.step({ Rink: { steer: 1 } })
    }
    const saved = yield* live.checkpoint
    const copy = yield* Session.restore(Root, saved)
    assert.equal(yield* copy.checkpoint, saved)
    const statuses = copy.read(s => s.scenes.filter(v => v.parentId).map(v => v.status))
    assert.deepEqual(yield* statuses, ["sleeping", "sleeping", "sleeping", "active"])
    for (const mode of ["racing", "split", "lobby", "split", "restart"] as const) {
      yield* live.send(Root, new Select({ mode }))
      yield* copy.send(Root, new Select({ mode }))
      const next = yield* live.step({ Rink: { steer: -1 } })
      const replay = yield* copy.step({ Rink: { steer: -1 } })
      // Load diagnostics are local to each session. The committed simulation must agree.
      assert.deepEqual(replay.frames, next.frames)
      assert.deepEqual(replay.state.scenes, next.state.scenes)
      assert.equal(replay.state.current.id, next.state.current.id)
      assert.equal(replay.state.pending, next.state.pending)
      assert.equal(yield* copy.checkpoint, yield* live.checkpoint)
      if (mode === "racing") assert.deepEqual(yield* statuses, ["paused", "paused", "active"])
      if (mode === "lobby") assert.equal(replay.state.current.id, 6)
    }
    let direct = Root.initial({}, { seed: 0xfeed })
    for (const mode of ["racing", "paused", "racing", "split", "lobby", "split", "restart"] as const) {
      direct = Root.step(direct, { messages: [new Select({ mode })] }).state
    }
    assert.deepEqual(yield* copy.read(s => s.current.state), direct.children.dice)
  }), 4000)

it.effect("checkpoints keep the committed tick, exclude pending work and never replay confirmed policies", () =>
  Effect.gen(function*() {
    const delivered = yield* Deferred.make<void>()
    const confirmations: Policy.Confirmation[] = []
    const Pending = Scene.define({
      name: "Pending", model: Schema.Literals(["home", "loading", "paused"]), messages: [Start, PauseRun],
      children: ({ model }) => ({
        requests: Scene.child(Requests, { props: {} }),
        race: model === "loading" && Scene.child(Race, { props: { runId: "loading" } }),
        pause: model === "paused" && Scene.child(Pause, { props: {} })
      })
    }).logic({
      init: () => "home",
      update: { Start: $ => $.set("loading"), PauseRun: $ => $.set("paused") }
    })
    const game = Pending.pipe(
      Scene.withPreparation(Scene.resources(Race, () => Effect.never)),
      Scene.withPolicy(Policy.on(Requests, RunRequested).make(({ confirmation }) => Effect.gen(function*() {
        confirmations.push(confirmation)
        yield* Deferred.succeed(delivered, undefined)
      })))
    )
    const match = yield* Session.open(game, {})
    yield* match.send(Requests, new RequestRun({ runId: "old" }))
    yield* match.send(Pending, new Start({ runId: "loading" }))
    yield* match.step()
    yield* Deferred.await(delivered)
    const pending = yield* match.read(s => s.pending)
    assert.ok(pending)
    const queued = yield* match.send(Requests, new RequestRun({ runId: "pending" }))
    const restored = yield* Session.restore(game, yield* match.checkpoint)
    yield* match.stop
    assert.ok((yield* Effect.flip(queued.awaitConfirmed)) instanceof Session.Closed)
    assert.equal(yield* restored.read(s => s.pending), undefined)
    const events = yield* Effect.forkChild(Stream.runCollect(restored.events), { startImmediately: true })
    assert.deepEqual((yield* restored.step()).frames[0]!.frame.receipts, [])
    yield* restored.send(Requests, new RequestRun({ runId: "new" }))
    assert.equal(yield* restored.read(s => s.pending), pending + 1)
    yield* restored.send(Pending, new PauseRun())
    assert.equal((yield* restored.step()).state.current.name, "Pause")
    while (confirmations.length < 2) yield* Effect.yieldNow
    yield* restored.stop
    assert.deepEqual(confirmations, [{ instance: 2, tick: 1, index: 0 }, { instance: 2, tick: 3, index: 0 }])
    assert.deepEqual((yield* Fiber.join(events)).map(e => [e.tick, e.event._tag]), [[3, "RunRequested"]])
  }), 4000)

it.effect("a single-scene session restores its props, clock and state with a new input queue", () =>
  Effect.gen(function*() {
    const game = Race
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
    assert.ok((yield* Effect.flip(Session.restore(WindRelay, json))) instanceof Session.InvalidCheckpoint)
    assert.ok((yield* Effect.flip(Session.restore(Rink, json))) instanceof Scene.InvalidCheckpoint)
  }), 4000)

it.effect("all members validate before leasing resources and a failed restore unwinds every owner", () =>
  Effect.gen(function*() {
    const match = yield* Session.open(WindRelay, {})
    yield* match.send(WindRelay, new Start({ runId: "one" }))
    yield* match.step()
    yield* match.send(WindRelay, new PauseRun())
    yield* match.step()
    const saved = yield* match.checkpoint
    yield* match.stop

    const log: string[] = []
    const acquire = (id: number) => Effect.acquireRelease(
      Effect.sync(() => { log.push("open " + id) }),
      () => Effect.sync(() => { log.push("close " + id) })
    )
    const game = WindRelay.pipe(
      Scene.withPreparation(Scene.resources(Race, (state, id) => {
        assert.equal(state.tick, 1)
        assert.equal(state.props.runId, "one")
        return acquire(id)
      })),
      Scene.withPreparation(Scene.resources(Pause, (_, id) => Effect.andThen(acquire(id), Effect.fail("offline" as const))))
    )
    const data = JSON.parse(saved)
    const [root, race, menu] = data.nodes
    for (const patch of [
      { format: 2 }, { game: "wrong" }, { version: 2 }, { initial: "Race" }, { scenes: [] },
      { nodes: [] }, { nodes: [root, root] }, { tick: 0 }, { lastId: 2 }, { lastKey: -1 }, { seed: -1 },
      { tick: Number.MAX_SAFE_INTEGER + 1 }, { typo: true }, { nodes: [root, menu, race] },
      ...[{ id: 3 }, { parentId: 2 }, { bound: { name: "pause", key: "wrong" } },
        { name: "missing" }, { status: "hidden" }, { checkpoint: "bad" },
        { checkpoint: Lobby.checkpoint(Lobby.initial({})) }, { checkpoint: JSON.stringify({
          ...JSON.parse(menu.checkpoint), version: 3
        }) }].map(fields => ({ nodes: [root, race, { ...menu, ...fields }] }))
    ]) {
      assert.ok((yield* Effect.flip(Session.restore(game, JSON.stringify({ ...data, ...patch })))) instanceof Session.InvalidCheckpoint)
    }
    assert.ok((yield* Effect.flip(Session.restore(game, "{"))) instanceof Session.InvalidCheckpoint)
    assert.deepEqual(log, [])
    assert.equal(yield* Effect.flip(Session.restore(game, saved)), "offline")
    assert.deepEqual(log, ["open 3", "open 4", "close 4", "close 3"])
    assert.throws(() => Scene.define({ name: "WindRelay", version: 0 }).logic({}), /version/)
    const upgraded = Scene.define({
      name: "WindRelay", version: 2, children: () => ({ lobby: Scene.child(Lobby, { props: {} }) })
    }).logic({})
    assert.ok((yield* Effect.flip(Session.restore(upgraded, saved))) instanceof Session.InvalidCheckpoint)
  }), 4000)

it.effect("interrupting restore releases even a suspended resource acquisition", () =>
  Effect.gen(function*() {
    const match = yield* Session.open(WindRelay, {})
    const saved = yield* match.checkpoint
    const ready = yield* Deferred.make<void>()
    let closed = 0
    const game = WindRelay.pipe(Scene.withPreparation(Scene.resources(Lobby, () => Effect.gen(function*() {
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
    const match = yield* Session.open(WindRelay, {})
    yield* match.send(WindRelay, new Start({ runId: "relay" }))
    yield* match.step()
    yield* match.send(Race, new Boost())
    yield* match.send(WindRelay, new PauseRun())
    yield* match.step()
    const saved = yield* match.checkpoint
    yield* match.stop
    const copy = yield* Session.restore(WindRelay, saved)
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
