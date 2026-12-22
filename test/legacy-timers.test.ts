/**
 * The old runtime's timer and named-random rules, over `Scene.define`, `Session.open` and `Replay.record`. Phase 6
 * deletes this file with them.
 *
 * What stays is kept on the kernel: `test/scene-kernel.test.ts: round 0 runs timers in key order, then messages,
 * presses and step, and a timer can cancel a later one`; `test/scene-timers.test.ts` for a timer set in `init` and a
 * node that waits from its own mount; `test/scene-checkpoint.test.ts` for malformed timer queues and random state;
 * and `test/timers.test.ts: a timer payload crosses a checkpoint through its own codec` for typed payloads. Recurring
 * timers (`$.every`), named random streams (`$.random.for`), delay validation, input tickets and `Replay` have no
 * kernel equivalent: see `design/rendering-api/COVERAGE.md`.
 */
import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Event, Message, Scene, Session, Tick } from "arcadekit"
import { Replay } from "arcadekit/replay"

class Added extends Event.make("Added", { value: Schema.Int }) {}
class Zero extends Event.make("Zero") {}
class Add extends Message.make("Add", { input: { value: Schema.NumberFromString } }) {}
const add = (value: number) => new Add({ value })
const clock = Tick.fixed(30)
const Counter = Scene.define({
  name: "Counter", clock, model: Schema.Array(Schema.Int), messages: [Add],
  events: [Added, Zero]
}).logic({
  init($) {
    $.every("b", 2, add(2))
    $.after("a", 4, add(99))
    $.after("a", 2, add(1))
    $.after("c", 2, add(0))
    return []
  },
  update: {
    Add($, { value }) {
      if (!value) return $.emit(new Zero())
      if (value === 2 && $.tick === 4) assert.equal($.cancel("b"), true)
      if (value === 1) $.after("d", 1, add(4))
      return $.set([...$.model, value]).emit(new Added({ value }))
    }
  }
})

it("one-shot and recurring timers run in key order before player messages and restore typed payloads", () => {
  const start = Counter.initial({})
  const json = Counter.checkpoint(start)
  assert.equal(JSON.parse(json).timers[0].message.value, "1")
  const saved = Effect.runSync(Counter.restore(json))
  assert.ok(saved.timers[0]!.message instanceof Add)
  assert.deepEqual(saved, start)
  const first = Counter.step(saved)
  assert.equal(first.state.timers, saved.timers)
  const due = Counter.step(first.state, { messages: [add(3)] })
  assert.deepEqual(due.scheduled.map(t => [t.key, t.receipt.message.value]), [["a", 1], ["b", 2], ["c", 0]])
  assert.deepEqual(due.events.map(e => e._tag), ["Added", "Added", "Zero", "Added"])
  assert.deepEqual(due.state.model, [1, 2, 3])
  assert.deepEqual(due.state.timers.map(t => [t.at, t.key]), [[3, "d"], [4, "b"]])
  const end = Counter.step(Counter.step(due.state).state)
  assert.deepEqual(end.state.model, [1, 2, 3, 4, 2])
  assert.equal(end.state.timers.length, 0)
  assert.equal(Counter.checkpoint(start), json)
})

it.effect("scheduled messages are replay evidence and never consume an input ticket", () =>
  Effect.gen(function*() {
    const program = Counter
    const session = yield* Session.open(program, {})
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
  }))

it("malformed timer queues and random cursors fail checkpoint validation", () => {
  const data = JSON.parse(Counter.checkpoint(Counter.initial({})))
  const [first] = data.timers
  for (const patch of [
    { timers: [first, first] }, { timers: [...data.timers].reverse() },
    { timers: [{ ...first, at: 0 }] }, { timers: [{ ...first, interval: 1 }] },
    { timers: [{ ...first, message: { _tag: "Other" } }] }, { timers: [{ ...first, message: { _tag: "Add", value: 3 } }] },
    { streams: [["a", 1], ["a", 2]] }, { streams: [["", 1]] }, { streams: [["k", 2 ** 32]] }
  ]) assert.ok(Effect.runSync(Effect.flip(Counter.restore(JSON.stringify({ ...data, ...patch })))) instanceof Scene.InvalidCheckpoint)
})

it("named streams start from the seed and are isolated from other streams and default draws", () => {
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

it("invalid delays, leaks and failed ticks cannot mutate a published queue or cursor", () => {
  let draw: () => number, cancel: () => boolean
  const test = Scene.define({
    name: "Clock", clock, model: Schema.Int, messages: [Add],
    events: [Added, Zero]
  }).logic({
    init($) {
      for (const n of [0, -1, 1.5, Infinity, NaN]) assert.throws(() => $.after("x", n, add(1)))
      assert.throws(() => $.every("", 1, add(2)))
      assert.throws(() => $.random.for(" "))
      $.after("a", 1, add(3))
      draw = $.random.for("spin")
      cancel = () => $.cancel("a")
      return 0
    },
    update: { Add($) {
      $.random.for("spin")()
      $.every("b", 2, add(4))
      return $.emit(new Added({ value: 3 }))
    } },
    step($) { $.after("x", Number.MAX_SAFE_INTEGER, add(1)); return 1 }
  })
  const start = test.initial({})
  assert.throws(() => draw(), /ended/)
  assert.throws(() => cancel(), /ended/)
  const before = test.checkpoint(start)
  assert.throws(() => test.step(start), RangeError)
  assert.equal(test.checkpoint(start), before)
})
