import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Event, Input, Message, Scene, Session, Tick } from "arcadekit"

class Rolled extends Event.make("Rolled", { value: Schema.Finite }) {}
class Show extends Message.make("Show", { input: { value: Schema.Finite } }) {}
class Restart extends Message.make("Restart") {}
const die = Scene.define({ name: "Die", model: Schema.Finite, events: [Rolled] }).logic({
  init: $ => $.random(),
  step($) {
    const value = $.random.for("roll")()
    return $.set(value).emit(new Rolled({ value }))
  }
})
const table = Scene.define({
  name: "Table", model: Schema.Finite, messages: [Show], events: [Rolled],
  children: () => ({
    die: Scene.child(die, { onEmit: ({ value }) => new Show({ value }) }),
    spare: Scene.child(die, { status: "paused" })
  })
}).logic({
  init: () => 0,
  update: { Show: ($, { value }) => $.set(value).emit(new Rolled({ value })) }
})

it.effect("nested onEmit reactions, child identity and random streams survive a checkpoint", () =>
  Effect.gen(function*() {
    const root = Scene.define({
      name: "Root", clock: Tick.fixed(20), messages: [Show, Restart],
      model: Schema.Struct({ value: Schema.Finite, round: Schema.Int }),
      children: ({ model }) => ({
        table: Scene.child(table, { key: String(model.round), onEmit: { Rolled: ({ value }) => new Show({ value }) } })
      })
    }).logic({
      init: () => ({ value: 0, round: 1 }),
      update: { Show: ($, { value }) => $.evolve({ value }), Restart: $ => $.evolve({ round: n => n + 1 }) }
    })
    const state = root.initial({}, { seed: 42 })
    const before = state.children.table.children
    assert.notEqual(before.die.model, before.spare.model)
    const frame = root.step(state)
    const after = frame.state.children.table.children
    assert.notEqual(after.die.model, before.die.model)
    assert.equal(after.spare, before.spare)
    assert.equal(after.die.model, frame.state.children.table.model)
    assert.equal(frame.state.model.value, after.die.model)
    assert.deepEqual(frame.childEvents?.map(group => group.path), [
      [{ name: "table", key: "1" }, { name: "die", key: "" }], [{ name: "table", key: "1" }]
    ])
    const stored = root.checkpoint(frame.state)
    const restored = yield* root.restore(stored)
    assert.deepEqual(root.step(restored), root.step(frame.state))
    const reset = root.step(restored, { messages: [new Restart()] })
    assert.equal(reset.state.children.table.tick, 0)
    assert.equal(reset.state.children.table.children.die.tick, 0)
    const corrupt = JSON.parse(stored)
    corrupt.children[0].state.children[0].key = "unexpected"
    assert.ok((yield* Effect.flip(root.restore(JSON.stringify(corrupt)))) instanceof Scene.InvalidCheckpoint)
  }))

it("rejects obsolete child options and leaves subscriptions to a session", () => {
  assert.equal("childMany" in Scene, false)
  assert.throws(() => Scene.child(die, { keys: ["a"] } as never), /Unknown child option keys/)
  assert.throws(() => Scene.child(die, { input: () => ({}) } as never), /Unknown child option input/)
  const scoped = Scene.define({ name: "Scoped" }).logic({ subscriptions: () => { throw new Error("unexpected subscription") } })
  const root = Scene.define({ name: "Parent", children: () => ({ nested: Scene.child(scoped, {}) }) }).logic({
    step($) {
      assert.equal("children" in $, false)
      assert.equal("children" in $.set($.model), false)
      return $.model
    }
  })
  assert.equal(root.step(root.initial({})).state.children.nested.tick, 1)
  assert.throws(() => Scene.define({ name: "Old", players: die } as never), /Unknown scene option/)
})

it.effect("keeps a child's own session controls independent of parent input", () =>
  Effect.gen(function*() {
    const input = Input.layout({ x: Input.axis() })
    const paddle = Scene.define({ name: "Paddle", input, model: Schema.Number })
      .logic({ init: () => 0, step: $ => $.input.x })
    const board = Scene.define({
      name: "Board", input, model: Schema.Number, children: () => ({ paddle: Scene.child(paddle, {}) })
    }).logic({ init: () => 0, step: $ => $.input.x })
    const direct = board.step(board.initial({}), { input: { x: 1 } })
    assert.equal(direct.state.model, 1)
    assert.equal(direct.state.children.paddle.model, 0)
    const local = yield* Session.open(board, {})
    const { state } = yield* local.step({ Board: { x: 1 }, Paddle: { x: -1 } })
    assert.equal(state.model, 1)
    assert.equal(state.children.paddle.model, -1)
  }))

it("rejects a different fixed clock", () => {
  const slow = Scene.define({ name: "Slow", clock: Tick.fixed(5) }).logic({})
  const fast = Scene.define({
    name: "Fast", clock: Tick.fixed(30), children: () => ({ slow: Scene.child(slow, {}) })
  }).logic({})
  assert.throws(() => fast.initial({}), /Conflicting child clock/)
})
