import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Deferred, Effect, Schema } from "effect"
import { Message, Event, Session, Input, Policy, Scene, Tick } from "arcadekit"
import { Replay, Snapshot } from "arcadekit/replay"
import { Couriers, Dispatch, Packages } from "../examples/couriers/couriers.ts"
import { Boost, Boosted, CoolingDown, Finished, Race } from "../examples/race/race.ts"
import { Continue, Lobby, Pause, PauseRun, Start, WindRelay } from "../examples/relay/relay.ts"
import { Rink } from "../examples/rink/rink.ts"

const practice = Race

it.effect("record, encode, verify and seek preserve ordered facts, receipts, inputs and policy isolation", () =>
  Effect.gen(function*() {
    let published = 0
    const finished = yield* Deferred.make<void>()
    const game = practice.pipe(Scene.withPolicy(Policy.on(Race, Finished).make(() => Effect.gen(function*() {
      published++
      yield* Deferred.succeed(finished, undefined)
    }))))
    const live = yield* Session.open(game, { runId: "r7" }, { seed: 5 })
    const recording = yield* Replay.record(live, { checkpointInterval: 31, build: "test" })
    const states = [yield* live.checkpoint]
    for (let i = 1; i <= 76; i++) {
      if (i === 1 || i === 31) yield* live.send(new Boost())
      if (i === 1) yield* live.send(new Boost())
      yield* live.step()
      states.push(yield* live.checkpoint)
    }
    yield* Deferred.await(finished)
    const tape = yield* Replay.decode(Replay.encode(yield* recording.stop))
    assert.ok(Object.isFrozen(tape.ticks[0]!.frames[0]!.receipts[0]!.message))
    const first = tape.ticks[0]!.frames[0]!
    assert.deepEqual(first.emissions, [
      { source: "Submission", index: 0, start: 0, count: 1 },
      { source: "Submission", index: 1, start: 1, count: 1 }
    ])
    assert.deepEqual(first.receipts, [{ message: { _tag: "Boost" } }, { message: { _tag: "Boost" } }])
    const raw = JSON.parse(Replay.encode(tape))
    raw.ticks[0].frames[0].emissions[1].index = 0
    const altered = yield* Replay.decode(JSON.stringify(raw))
    const error = yield* Effect.flip(Replay.verify(game, altered, { build: "test" }))
    assert.ok(error instanceof Replay.Diverged)
    assert.deepEqual(error.path, ["emissions", 1, "index"])
    assert.equal(tape.endTick, 76)
    const options = { build: "test" }
    const end = yield* Replay.verify(game, tape, options)
    assert.equal(end.checkpoint, states[76])
    assert.deepEqual(end.frame?.events, [new Finished({ ticks: 76 })])
    for (const tick of [0, 1, 30, 31, 32, 62, 63, 76]) {
      const point = yield* Replay.seek(game, tape, tick, options)
      assert.equal(point.tick, tick)
      assert.equal(point.checkpoint, states[tick])
      assert.equal(point.hash, Snapshot.hash(states[tick]!))
      if (tick === 0) assert.equal(point.frame, undefined)
      if (tick === 31) assert.deepEqual(point.frame?.events, [new Boosted({ readyAt: 61 })])
    }
    const { frame } = yield* Replay.seek(game, tape, 1, options)
    assert.deepEqual(frame!.receipts[1], { tick: 1, message: new Boost() })
    assert.deepEqual(frame!.events[1], new CoolingDown({ remaining: 30 }))
    const branch = yield* Replay.branch(game, tape, 30, options)
    const original = yield* live.checkpoint
    for (let i = 31; i <= 88; i++) yield* branch.step()
    assert.equal(yield* branch.read(s => s.model.finished), true)
    assert.equal(yield* live.checkpoint, original)
    assert.equal(published, 1)
    assert.ok((yield* Effect.flip(Replay.verify(game, tape))) instanceof Replay.InvalidReplay)
    assert.ok((yield* Effect.flip(Replay.verify(game, tape, { build: "other" }))) instanceof Replay.InvalidReplay)
    assert.ok((yield* Effect.flip(Replay.seek(game, tape, 77, options))) instanceof Replay.InvalidReplay)
    assert.ok((yield* Effect.flip(Replay.verify(Rink, tape, options))) instanceof Replay.InvalidReplay)
  }), 5000)

class Jumped extends Event.make("Jumped", { amount: Schema.NumberFromString }) {}
class Jump extends Message.make("Jump", { input: { amount: Schema.NumberFromString } }) {}
function jumper(change: "model" | "event" | "throw" | "none" = "none") {
  return Scene.define({
    name: "Jumper", clock: Tick.fixed(60), messages: [Jump],
    events: [Jumped], model: Schema.Struct({ x: Schema.Finite }),
    input: Input.layout({ move: Input.axis(), jump: Input.button() })
  }).logic({
    init: () => ({ x: 0 }),
    update: { Jump: ($, message) => $.emit(new Jumped({ amount: message.amount + Number(change === "event") })) },
    step: $ => {
      if (change === "throw" && $.tick === 4) throw new Error("oops")
      const extra = change === "model" && $.tick === 4 ? 1 : 0
      return $.set({ x: $.model.x + $.random() + $.input.move + Number($.input.jump) + extra })
    }
  })
}

it.effect("the first divergence names the field and tick even when later checkpoints match their own hashes", () =>
  Effect.gen(function*() {
    const game = jumper()
    const live = yield* Session.open(game, {}, { seed: 55 })
    const recorder = yield* Replay.record(live, { checkpointInterval: 5 })
    const controls = { move: 0.5, jump: true }
    for (let i = 1; i <= 12; i++) {
      if (i === 3) yield* live.send(new Jump({ amount: 7 }))
      yield* live.step(i === 3 ? controls : {})
    }
    controls.move = -1
    const tape = yield* Replay.decode(Replay.encode(yield* recorder.stop))
    assert.deepEqual(tape.ticks[2]!.frames[0]!.inputs[0], { move: 0.5, jump: true })
    assert.equal(tape.ticks[2]!.frames[0]!.receipts[0]!.message.amount, "7")
    assert.deepEqual((yield* Replay.seek(game, tape, 3)).frame?.events, [new Jumped({ amount: 7 })])
    assert.equal((yield* Replay.verify(game, tape)).checkpoint, yield* live.checkpoint)
    const mismatch = yield* Effect.flip(Replay.verify(jumper("model"), tape))
    assert.ok(mismatch instanceof Replay.Diverged)
    assert.equal(mismatch.tick, 4)
    assert.equal(mismatch.scene, "Jumper")
    assert.deepEqual(mismatch.path, ["state", "model", "x"])
    assert.equal(mismatch.actual, Number(mismatch.expected) + 1)
    const event = yield* Effect.flip(Replay.verify(jumper("event"), tape))
    assert.ok(event instanceof Replay.Diverged)
    assert.equal(event.tick, 3)
    assert.deepEqual(event.path, ["events", 0, "amount"])
    assert.equal(event.actual, "8")
    const bug = yield* Effect.flip(Replay.verify(jumper("throw"), tape))
    assert.ok(bug instanceof Replay.SimulationFailed)
    assert.equal(bug.tick, 4)
    assert.equal(bug.scene, "Jumper")
    // A bounded seek executes only the tail after the nearest earlier anchor.
    assert.equal((yield* Replay.seek(jumper("throw"), tape, 12)).checkpoint, yield* live.checkpoint)
  }), 5000)

it.effect("a bounded recorder rotates whole intervals, owns immutable snapshots and detaches on scope close", () =>
  Effect.gen(function*() {
    const game = Rink
    const live = yield* Session.open(game, {})
    for (let i = 0; i < 5; i++) yield* live.step()
    const recorder = yield* Effect.scoped(Effect.gen(function*() {
      const recorder = yield* Replay.record(live, { checkpointInterval: 2, maxTicks: 5 })
      const before = yield* recorder.snapshot
      assert.equal(before.initial.tick, 5)
      assert.equal((yield* Replay.verify(game, before)).tick, 5)
      for (let i = 0; i < 10; i++) yield* live.step({ steer: 1 })
      assert.equal(before.ticks.length, 0)
      return recorder
    }))
    const tape = yield* recorder.snapshot
    assert.equal(tape.initial.tick, 11)
    assert.equal(tape.ticks.length, 4)
    assert.equal((yield* Replay.verify(game, tape)).checkpoint, yield* live.checkpoint)
    assert.ok((yield* Effect.flip(Replay.seek(game, tape, 10))) instanceof Replay.InvalidReplay)
    yield* live.step()
    assert.equal((yield* recorder.stop).endTick, 15)
    assert.ok((yield* Effect.flip(Replay.record(live, { maxTicks: 0 }))) instanceof Replay.RecordingError)
    assert.ok((yield* Effect.flip(Replay.record(live, { maxTicks: 2, checkpointInterval: 3 }))) instanceof Replay.RecordingError)
  }), 5000)

it.effect("composed playback checks declared children, active siblings, sleeping children and the original match clock", () =>
  Effect.gen(function*() {
    const tree = (move: boolean) => Scene.define({
      name: "WindRelay", messages: [Start, PauseRun, Continue],
      model: Schema.Struct({ run: Schema.NullOr(Schema.String), sleeping: Schema.Boolean }),
      mounts: ({ model: { run, sleeping } }) => {
        const status = sleeping ? "sleeping" : "active"
        return {
          lobby: run === null && Scene.hosted(Lobby, { props: {} }),
          race: run !== null && Scene.hosted(Race, { props: { runId: run }, status }),
          rink: run !== null && Scene.hosted(Rink, { props: {}, status }),
          menu: sleeping && Scene.hosted(Pause, { props: {} })
        }
      }
    }).logic({
      init: () => ({ run: null, sleeping: false }),
      update: {
        Start: ($, { runId }) => move ? $.evolve({ run: runId }) : $.model,
        PauseRun: $ => $.evolve({ sleeping: true }),
        Continue: $ => $.evolve({ sleeping: false })
      }
    })
    const root = tree(true)
    const game = root
    const live = yield* Session.open(game, {}, { seed: 99 })
    const recorder = yield* Replay.record(live, { checkpointInterval: 3 })
    yield* live.send(root, new Start({ runId: "game" }))
    yield* live.step()
    yield* live.step()
    yield* live.send(Race, new Boost())
    yield* live.send(root, new PauseRun())
    yield* live.step({ Rink: { steer: 1 } })
    yield* live.step()
    yield* live.send(root, new Continue())
    yield* live.step()
    yield* live.step({ Rink: { steer: -0.5 } })
    const tape = yield* Replay.decode(Replay.encode(yield* recorder.stop))
    const end = yield* Replay.verify(game, tape)
    assert.equal(end.checkpoint, yield* live.checkpoint)
    assert.deepEqual(end.state.scenes.map(m => m.name), ["WindRelay", "Race", "Rink"])
    const pause = yield* Replay.seek(game, tape, 4)
    assert.deepEqual(pause.state.scenes.map(m => m.status), ["active", "sleeping", "sleeping", "active"])
    assert.deepEqual(pause.frames.map(f => f.name), ["Pause", "WindRelay"])
    const branch = yield* Replay.branch(game, tape, 4)
    yield* branch.send(root, new Continue())
    yield* branch.step()
    yield* branch.step({ Rink: { steer: -0.5 } })
    assert.equal(yield* branch.checkpoint, end.checkpoint)
    const wrong = tree(false)
    const mismatch = yield* Effect.flip(Replay.verify(wrong, tape))
    assert.ok(mismatch instanceof Replay.Diverged)
    assert.equal(mismatch.tick, 1)
    assert.ok(mismatch.path.length > 0)
  }), 5000)

it.effect("async preparations replay at the recorded boundary without I/O, including failed and superseded requests", () =>
  Effect.gen(function*() {
    const gate = yield* Deferred.make<void>()
    const Course = Scene.define({
      name: "Course", clock: Tick.fixed(60), props: Schema.Struct({ index: Schema.NumberFromString }),
      model: Schema.Struct({ x: Schema.Int }), prepared: Schema.Struct({ speed: Schema.NumberFromString })
    }).logic({
      init: $ => ({ x: $.props.index * $.prepared.speed }),
      step: $ => $.evolve({ x: x => x + $.prepared.speed })
    })
    let requests = 0
    let resources = 0
    const Loading = Scene.define({
      name: "Loading", model: Schema.Int, messages: [Start],
      mounts: ({ model }) => ({
        lobby: model < 0 && Scene.hosted(Lobby, { props: {} }),
        course: model >= 0 && Scene.hosted(Course, { props: { index: model }, key: String(model) })
      })
    }).logic({
      init: () => -1,
      update: { Start: ($, { runId }) => $.set(runId === "bad" ? 0 : runId === "stale" ? 1 : 2) }
    })
    const game = Loading.pipe(
      Scene.withPreparation(Scene.prepare(Course, ({ props }) => Effect.gen(function*() {
        requests++
        if (props.index === 0) return yield* Effect.fail("unavailable")
        yield* Deferred.await(gate)
        return { speed: 5 }
      }))),
      Scene.withPreparation(Scene.resources(Course, () => Effect.sync(() => { resources++ })))
    )
    const live = yield* Session.open(game, {})
    const recorder = yield* Replay.record(live)
    for (const runId of ["bad", "stale", "async"]) {
      yield* live.send(Loading, new Start({ runId }))
      yield* live.step()
    }
    const key = yield* live.read(s => s.pending)
    assert.equal(key, 3)
    const midway = yield* Replay.record(live)
    const start = yield* Replay.seek(game, yield* midway.snapshot, 3)
    assert.equal(start.state.pending, key)
    yield* Deferred.succeed(gate, undefined)
    while (!resources) yield* Effect.yieldNow
    yield* live.step()
    yield* live.step()
    const tape = yield* Replay.decode(Replay.encode(yield* recorder.stop))
    assert.ok(tape.ticks[0]!.boundary?.failed)
    assert.ok(tape.ticks[1]!.boundary?.pending)
    const committed = JSON.parse(tape.ticks[3]!.boundary!.tree!)
    assert.equal(JSON.parse(committed.nodes[1].checkpoint).props.index, "2")
    assert.equal((yield* Replay.seek(game, tape, 3)).state.pending, key)
    const point = yield* Replay.verify(game, tape)
    assert.equal(point.checkpoint, yield* live.checkpoint)
    assert.equal((yield* Replay.verify(game, yield* midway.stop)).checkpoint, point.checkpoint)
    assert.deepEqual(point.state.current.state.model, { x: 15 })
    const branch = yield* Replay.branch(game, tape, 4)
    yield* branch.step()
    assert.equal(yield* branch.checkpoint, point.checkpoint)
    const alternate = yield* Replay.branch(game, tape, 0, {
      prepare: { Course: props => ({ speed: props.index + 1 }) }
    })
    yield* alternate.send(Loading, new Start({ runId: "fixture" }))
    assert.deepEqual((yield* alternate.step()).state.current.state.model, { x: 6 })
    assert.equal(requests, 3)
    assert.equal(resources, 1)
  }), 5000)

it.effect("corrupt ticks, unknown messages and mismatched checkpoints report typed errors", () =>
  Effect.gen(function*() {
    const live = yield* Session.open(practice, { runId: "bad" })
    const recorder = yield* Replay.record(live, { checkpointInterval: 2 })
    yield* live.send(new Boost())
    yield* live.step()
    yield* live.step()
    const json = Replay.encode(yield* recorder.stop)
    const raw = JSON.parse(json)
    for (const bad of [
      "{", { ...raw, version: 5 }, { ...raw, format: 5 }, { ...raw, random: "unknown" },
      { ...raw, endTick: 99 }, { ...raw, ticks: raw.ticks.slice(1) }, { ...raw, ticks: raw.ticks.toReversed() },
      { ...raw, initial: { ...raw.initial, checkpoint: "null" } },
      { ...raw, ticks: [raw.ticks[0], { ...raw.ticks[1], checkpoint: raw.initial.checkpoint }] }
    ]) {
      const error = yield* Effect.flip(Replay.decode(typeof bad === "string" ? bad : JSON.stringify(bad)))
      assert.ok(error instanceof Replay.InvalidReplay)
    }
    for (const message of [{ _tag: "unknown" }, { _tag: "Boost", extra: true }]) {
      const data = JSON.parse(json)
      data.ticks[0].frames[0].receipts[0].message = message
      const tape = yield* Replay.decode(JSON.stringify(data))
      const error = yield* Effect.flip(Replay.verify(practice, tape))
      assert.ok(error instanceof Replay.InvalidReplay)
      assert.equal(error.tick, 1)
    }
  }), 5000)

it.effect("failed ticks and queued messages never enter the recording, and capture failures stay outside gameplay", () =>
  Effect.gen(function*() {
    const live = yield* Session.open(jumper("throw"), {})
    const recorder = yield* Replay.record(live)
    for (let i = 1; i <= 3; i++) yield* live.step()
    yield* live.send(new Jump({ amount: 8 }))
    assert.ok((yield* Effect.flip(live.step())) instanceof Session.TickFailed)
    const tape = yield* recorder.stop
    assert.equal(tape.endTick, 3)
    assert.equal((yield* Replay.verify(jumper(), tape)).checkpoint, yield* live.checkpoint)

    const broken = Scene.define({ name: "Broken", clock: Tick.fixed(60), model: Schema.Struct({ x: Schema.Number }) })
      .logic({ init: () => ({ x: 0 }), step: () => ({ x: Infinity }) })
    const match = yield* Session.open(broken, {})
    const bad = yield* Replay.record(match)
    assert.equal((yield* match.step()).state.model.x, Infinity)
    assert.equal((yield* Effect.flip(bad.stop)).tick, 1)
    assert.equal((yield* match.step()).state.tick, 2)
  }), 5000)

it.effect("snapshot and recording comparisons use canonical field order and identify the earliest differing input", () =>
  Effect.gen(function*() {
    const game = Rink
    const original = yield* Session.open(game, {})
    const other = yield* Session.open(game, {})
    const a = yield* Replay.record(original, { checkpointInterval: 2 })
    const b = yield* Replay.record(other, { checkpointInterval: 3 })
    for (let tick = 1; tick <= 5; tick++) {
      yield* original.step()
      yield* other.step()
    }
    assert.equal(Replay.diff(yield* a.snapshot, yield* b.snapshot), undefined)
    yield* original.step({ steer: -1 })
    yield* other.step({ steer: 1 })
    const changed = Replay.diff(yield* a.stop, yield* b.stop)
    assert.equal(changed?.tick, 6)
    assert.equal(changed?.scene, "Rink")
    assert.deepEqual(changed?.path, ["frames", 0, "inputs", 0, "steer"])
    const left = yield* original.checkpoint
    const right = yield* other.checkpoint
    const reordered = JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(left)).reverse()))
    assert.equal(Snapshot.hash(left), Snapshot.hash(reordered))
    assert.equal(Snapshot.diff(left, reordered), undefined)
    assert.deepEqual(Snapshot.diff(left, right), { path: ["model", "x"], expected: 158, actual: 162 })

    const m = yield* Session.open(WindRelay, {})
    const stack = yield* m.checkpoint
    const data = JSON.parse(stack)
    const member = data.nodes[0]
    member.checkpoint = JSON.stringify({ ...JSON.parse(member.checkpoint), randomState: 1 })
    assert.deepEqual(Snapshot.diff(stack, JSON.stringify(data))?.path,
      ["nodes", 0, "checkpoint", "randomState"])
  }), 5000)

it.effect("full world tracing pinpoints an individual ECS field and replays through entity retirement", () =>
  Effect.gen(function*() {
    const game = Couriers
    const live = yield* Session.open(game, {})
    const recorder = yield* Replay.record(live, { worlds: "full", checkpointInterval: 3 })
    const compact = yield* Replay.record(live)
    yield* live.send(new Dispatch({ parcel: "first", speed: 2 }))
    for (let tick = 0; tick < 7; tick++) yield* live.step()
    const tape = yield* Replay.decode(Replay.encode(yield* recorder.stop))
    const before = yield* Replay.seek(game, tape, 4)
    assert.equal(Replay.diff(tape, yield* compact.stop), undefined)
    assert.equal(before.state.world.rows(Packages)[0]!.at.x, 8)
    const end = yield* Replay.verify(game, tape)
    assert.equal(end.state.model.delivered, 1)
    assert.equal(end.checkpoint, yield* live.checkpoint)
    const edited = JSON.parse(Replay.encode(tape))
    edited.ticks[1].frames[0].state.world.rows[0][0][1].x = 5
    const changed = yield* Replay.decode(JSON.stringify(edited))
    const error = yield* Effect.flip(Replay.verify(game, changed))
    assert.ok(error instanceof Replay.Diverged)
    assert.equal(error.tick, 2)
    assert.deepEqual(error.path, ["state", "world", "rows", 0, 0, 1, "x"])
    assert.equal(error.actual, 4)
  }), 5000)
