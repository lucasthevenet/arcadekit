import { strict as assert } from "node:assert"
import { test } from "node:test"
import { Effect, Schema } from "effect"
import { Action, Event, Game, Rejection, Scene, Tick } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Multiplayer } from "arcadekit/multiplayer"
import { Catch, Paint, Starfall, period, rounds } from "../examples/timers.ts"

class Added extends Event.make("Added", { value: Schema.Int }) {}
class Zero extends Rejection.make("Zero") {}
class Add extends Action.make("Add", {
  input: { value: Schema.NumberFromString }, events: [Added], rejects: [Zero]
}) {}
const add = (value: number) => new Add({ value })
const clock = Tick.fixed(30)
const Counter = Scene.define({ name: "Counter", clock, model: Schema.Array(Schema.Int), actions: [Add] }).logic({
  init($) {
    $.every("b", 2, add(2))
    $.after("a", 4, add(99))
    $.after("a", 2, add(1))
    $.after("c", 2, add(0))
    return []
  },
  decide: { Add: (_, { value }) => value ? [new Added({ value })] : new Zero() },
  evolve: {
    Added(m, { value }, $) {
      if (value === 2 && $.tick === 4) assert.equal($.cancel("b"), true)
      if (value === 1) $.after("d", 1, add(4))
      return [...m, value]
    }
  }
})

test("one-shot and recurring timers run in key order before player actions and restore typed payloads", () => {
  const start = Counter.initial({})
  const json = Counter.checkpoint(start)
  assert.equal(JSON.parse(json).timers[0].action.value, "1")
  const saved = Effect.runSync(Counter.restore(json))
  assert.ok(saved.timers[0]!.action instanceof Add)
  assert.deepEqual(saved, start)
  const first = Counter.step(saved)
  assert.equal(first.state.timers, saved.timers)
  const due = Counter.step(first.state, { actions: [add(3)] })
  assert.deepEqual(due.scheduled.map(t => [t.key, t.receipt._tag]),
    [["a", "Accepted"], ["b", "Accepted"], ["c", "Rejected"]])
  assert.deepEqual(due.state.model, [1, 2, 3])
  assert.deepEqual(due.state.timers.map(t => [t.at, t.key]), [[3, "d"], [4, "b"]])
  const end = Counter.step(Counter.step(due.state).state)
  assert.deepEqual(end.state.model, [1, 2, 3, 4, 2])
  assert.equal(end.state.timers.length, 0)
  assert.equal(Counter.checkpoint(start), json)
})

test("scheduled actions are replay evidence and never consume an input ticket", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const program = Game.fromScene(Counter)
    const session = yield* Game.open(program, {})
    const recorder = yield* Replay.record(session, { checkpointInterval: 2 })
    yield* session.step()
    const t = yield* session.send(add(3))
    const frame = yield* session.step()
    assert.equal(yield* t.awaitConfirmed, frame.receipts[0])
    yield* session.step()
    yield* session.step()
    const tape = yield* Replay.decode(Replay.encode(yield* recorder.stop))
    assert.equal(tape.ticks[1]!.frames[0]!.receipts.length, 1)
    assert.equal(tape.ticks[1]!.frames[0]!.scheduled?.length, 3)
    assert.equal((yield* Replay.verify(program, tape)).checkpoint, yield* session.checkpoint)
    assert.deepEqual((yield* Replay.seek(program, tape, 3)).state.model, [1, 2, 3, 4])
  }))))

test("malformed timer queues and random cursors fail checkpoint validation", () => {
  const data = JSON.parse(Counter.checkpoint(Counter.initial({})))
  const [first] = data.timers
  for (const patch of [
    { timers: [first, first] }, { timers: [...data.timers].reverse() },
    { timers: [{ ...first, at: 0 }] }, { timers: [{ ...first, interval: 1 }] },
    { timers: [{ ...first, action: { _tag: "Other" } }] }, { timers: [{ ...first, action: { _tag: "Add", value: 3 } }] },
    { streams: [["a", 1], ["a", 2]] }, { streams: [["", 1]] }, { streams: [["k", 2 ** 32]] }
  ]) assert.ok(Effect.runSync(Effect.flip(Counter.restore(JSON.stringify({ ...data, ...patch })))) instanceof Scene.InvalidCheckpoint)
})

test("named streams start from the seed and are isolated from other streams and default draws", () => {
  const make = (noise: number) => Scene.define({ name: "Draw", clock, model: Schema.Array(Schema.Finite) }).logic({
    init({ random }) {
      for (let i = 0; i < noise; i++) random()
      return []
    },
    step($) {
      const loot = $.random.for("loot")
      const n = loot()
      for (let i = 0; i < noise; i++) $.random.for("effects")()
      return [n, $.random.for("loot")(), loot()]
    }
  })
  const a = make(0), b = make(50)
  const fresh = a.step(a.initial({}, { seed: 123 })).state
  const original = b.initial({}, { seed: 123 })
  const first = b.step(Effect.runSync(b.restore(b.checkpoint(original)))).state
  assert.deepEqual(first.model, fresh.model)
  assert.equal(new Set(fresh.model).size, 3)
  assert.notDeepEqual(first.model, b.step(b.initial({}, { seed: 124 })).state.model)
  assert.deepEqual(b.step(Effect.runSync(b.restore(b.checkpoint(first)))).state.model, a.step(fresh).state.model)
  assert.deepEqual(first.streams.map(([k]) => k), ["effects", "loot"])
})

test("invalid delays, leaks and failed ticks cannot mutate a published queue or cursor", () => {
  let draw: () => number, cancel: () => boolean
  const test = Scene.define({ name: "Clock", clock, model: Schema.Int, actions: [Add] }).logic({
    init($) {
      for (const n of [0, -1, 1.5, Infinity, NaN]) assert.throws(() => $.after("x", n, add(1)))
      assert.throws(() => $.every("", 1, add(2)))
      assert.throws(() => $.random.for(" "))
      $.after("a", 1, add(3))
      draw = $.random.for("spin")
      cancel = () => $.cancel("a")
      return 0
    },
    decide: { Add: () => [new Added({ value: 3 })] },
    evolve: { Added(m, _, $) { $.random.for("spin")(); $.every("b", 2, add(4)); return m } },
    step($) { $.after("x", Number.MAX_SAFE_INTEGER, add(1)); return 1 }
  })
  const start = test.initial({})
  assert.throws(() => draw(), /ended/)
  assert.throws(() => cancel(), /ended/)
  const before = test.checkpoint(start)
  assert.throws(() => test.step(start), RangeError)
  assert.equal(test.checkpoint(start), before)
})

test("every star is catchable once across different skies and the last timer stops", () => {
  let plain = Starfall.initial({}), colored = plain
  for (let i = 0; i < rounds * period; i++) {
    assert.equal(plain.model.star, colored.model.star)
    const hit = new Catch({ cell: plain.model.star })
    const actions = i % period === 0 ? [hit, hit] : []
    const frame = Starfall.step(plain, { actions })
    if (actions.length) assert.equal(frame.receipts[1]!._tag, "Rejected")
    plain = frame.state
    colored = Starfall.step(colored, { actions: [new Paint(), ...actions] }).state
  }
  assert.deepEqual(plain.timers, [])
  assert.equal(plain.model.finished, true)
  assert.equal(colored.model.score, rounds)
  assert.equal(Starfall.step(plain).state.model, plain.model)
})

test("a late multiplayer action replays the same scheduled star and stream cursor", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const rules = Multiplayer.define(Game.fromScene(Starfall), {
      players: ["P"], input: {}, command: Schema.Boolean,
      batch: ({ players }) => ({ actions: players.P.commands.map(() => new Paint()) })
    })
    const host = yield* Multiplayer.host(rules, {}, { match: "sky" })
    const client = yield* Multiplayer.client(rules, "P", yield* host.snapshot)
    for (let i = 1; i < period - 1; i++) {
      yield* host.receive("P", (yield* client.step({})).packet)
      yield* host.step()
      yield* client.receive(yield* host.confirm())
    }
    const late = yield* client.step({ commands: [true] })
    yield* host.step()
    yield* host.receive("P", (yield* client.step({})).packet)
    yield* host.step()
    const before = yield* host.read(s => s.predicted)
    const { rollback } = yield* host.receive("P", late.packet)
    assert.deepEqual(rollback, { from: period - 1, through: period })
    const after = yield* host.read(s => s.predicted)
    assert.equal(after.model.star, before.model.star)
    assert.equal(after.model.round, 2)
    assert.notEqual(after.model.sky, before.model.sky)
    assert.deepEqual(after.timers, before.timers)
    yield* client.receive(yield* host.confirm())
    yield* client.receive(yield* host.confirm())
    assert.equal(yield* client.checkpoint, yield* host.checkpoint)
  }))))
