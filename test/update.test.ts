import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Message, Event, Scene, Tick } from "arcadekit"

class Added extends Event.make("Added", { n: Schema.Int }) {}
class Bad extends Event.make("Bad") {}
class Clear extends Message.make("Clear") {}
class Add extends Message.player("Add", { input: { n: Schema.Int } }) {}

const Counter = Scene.define({
  name: "Counter", model: Schema.Struct({ n: Schema.Int }), clock: Tick.fixed(10), messages: [Clear, Add],
  events: [Added, Bad]
}).logic({
  init: () => ({ n: 0 }),
  update: {
    Clear: $ => $.set({ n: 0 }),
    Add: ($, { n }) => {
      if (n < 0) {
        $.random()
        $.random.for("die")()
        $.after("discard", 1, new Clear())
        return $.emit(new Bad())
      }
      return $.evolve({ n: value => value + n }).evolve({ n: value => value + $.player.slot })
        .emit(new Added({ n }))
    }
  }
})

it("commits random draws and timers even when an attempt leaves the model unchanged", () => {
  const start = Counter.initial({}, { players: 2 })
  const add = (n: number) => ({ player: { slot: 1 }, message: new Add({ n }) })
  const frame = Counter.step(start, { messages: [add(1), add(-1), add(2)] })
  assert.deepEqual(frame.state.model, { n: 5 })
  assert.notEqual(frame.state.randomState, start.randomState)
  assert.deepEqual(frame.state.timers.map(t => t.key), ["discard"])
  assert.equal(frame.state.streams.length, 1)
  assert.deepEqual(frame.events, [new Added({ n: 1 }), new Bad(), new Added({ n: 2 })])
  assert.deepEqual(frame.receipts.map(r => r.tick), [1, 1, 1])
  const cleared = Counter.step(frame.state)
  assert.equal(cleared.scheduled[0]?.receipt.message._tag, "Clear")
  assert.equal(cleared.state.model.n, 0)
  assert.deepEqual(cleared.events, [])
})

it("keeps destructured update methods bound to their own result", () => {
  const scene = Scene.define({
    name: "Branches", model: Schema.Int, messages: [Add],
    events: [Added, Bad]
  }).logic({
    init: () => 0,
    update: {
      Add: ({ set }, { n }) => {
        const { emit } = set(n)
        emit(new Added({ n: -1 })).set(-1)
        return emit(new Added({ n }))
      }
    }
  })
  const frame = scene.step(scene.initial({}), { messages: [{ player: { slot: 0 }, message: new Add({ n: 2 }) }] })
  assert.equal(frame.state.model, 2)
  assert.deepEqual(frame.events, [new Added({ n: 2 })])
})

it("allows a stateless scene with no identity handlers", () => {
  const Empty = Scene.define({ name: "Empty" }).logic({})
  assert.deepEqual(Empty.step(Empty.initial({})).state.model, {})
})

it("checks update output at the JavaScript boundary", () => {
  for (const handler of [() => Effect.void, () => Promise.resolve(2), ($: Scene.Update<typeof Counter.spec, typeof Add>) => $.emit(new Added({ n: 2 }))]) {
    const scene = Scene.define({ name: "Invalid", messages: [Clear] }).logic({ update: { Clear: handler as never } })
    assert.throws(() => scene.step(scene.initial({}), { messages: [new Clear()] }), /synchronous|Undeclared/)
  }
})

it("shares the scene event registry across handlers and rejects duplicate registrations", () => {
  const spec = { name: "Signals", messages: [Clear, Add], events: [Bad] } as const
  const game = Scene.define(spec).logic({
    update: { Clear: $ => $.emit(new Bad()), Add: $ => $.emit(new Bad()) }
  })
  const frame = game.step(game.initial({}), { messages: [new Clear(), game.local(new Add({ n: 1 }))] })
  assert.deepEqual(frame.events, [new Bad(), new Bad()])
  assert.throws(() => Scene.define({ name: "Duplicate", events: [Bad, Bad] }).logic({}), /Duplicate event/)
})

it("reports retired message and scene options to callers without TypeScript", () => {
  for (const key of ["events", "rejects"]) {
    assert.throws(() => Message.make("Old", { [key]: [] } as never), /Unknown message option/)
    assert.throws(() => Message.player("Old", { [key]: [] } as never), /Unknown message option/)
  }
  for (const key of ["actions", "rejections", "rejects"]) {
    assert.throws(() => Scene.define({ name: "Old", [key]: [] } as never), /Unknown scene option/)
  }
})
