import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Event, Input, Message, Scene, Tick } from "arcadekit"

class Roll extends Message.make("Roll") {}
class Rolled extends Event.make("Rolled") {}
const die = Scene.define({ name: "Die", model: Schema.Finite, messages: [Roll], events: [Rolled] }).logic({
  init: $ => $.random(),
  update: { Roll: $ => $.set($.random.for("roll")()).emit(new Rolled()) }
})
const table = Scene.define({
  name: "Table", model: Schema.Array(Schema.String), messages: [Roll],
  children: ({ model }) => ({
    loose: Scene.childMany(die, { keys: model }),
    spare: Scene.child(die, {})
  })
}).logic({
  init: () => ["one", "two"],
  update: { Roll: $ => $.children.loose.send("one", new Roll()).set(["two", "one", "three"]) }
})

it.effect("non-player keys survive reordering and restore nested state and random streams", () =>
  Effect.gen(function*() {
    const root = Scene.define({
      name: "Root", clock: Tick.fixed(20), messages: [Roll],
      children: () => ({ table: Scene.child(table, {}) })
    }).logic({ update: { Roll: $ => $.children.table.send(new Roll()) } })
    const state = root.initial({}, { seed: 42 })
    const before = state.children.table.children
    assert.notEqual(before.loose.one!.model, before.spare.model)
    const frame = root.step(state, { messages: [new Roll()] })
    const after = frame.state.children.table.children
    assert.notEqual(after.loose.one!.model, before.loose.one!.model)
    assert.equal(after.loose.two!.model, before.loose.two!.model)
    assert.equal(after.loose.three!.tick, 0)
    assert.deepEqual(frame.childEvents?.[0]?.path, [{ name: "table", key: "" }, { name: "loose", key: "one" }])
    const restored = yield* root.restore(root.checkpoint(frame.state))
    assert.deepEqual(root.step(restored, { messages: [new Roll()] }), root.step(frame.state, { messages: [new Roll()] }))
  }))

it("rejects duplicate keys and obsolete options while simulating children without subscriptions", () => {
  const invalid = Scene.define({
    name: "Duplicate", children: () => ({ dice: Scene.childMany(die, { keys: ["a", "a"] }) })
  }).logic({})
  assert.throws(() => invalid.initial({}), /duplicate child key/)
  const scoped = Scene.define({ name: "Scoped" }).logic({ subscriptions: () => { throw new Error("unexpected subscription") } })
  const root = Scene.define({ name: "Parent", children: () => ({ nested: Scene.child(scoped, {}) }) }).logic({})
  assert.equal(root.step(root.initial({})).state.children.nested.tick, 1)
  assert.throws(() => Scene.define({ name: "Old", players: die } as never), /Unknown scene option/)
})

it("maps parent controls into a different child layout", () => {
  const paddle = Scene.define({
    name: "Paddle", input: Input.layout({ x: Input.axis() }), model: Schema.Number
  }).logic({ init: () => 0, step: $ => $.input.x })
  const surface = Scene.define({
    name: "Board", input: Input.layout({ move: Input.axis() }),
    children: () => ({ paddle: Scene.child(paddle, {
      input: (frame: Scene.InputFrame<{ move: number }>) => ({ x: frame.input.move })
    }) })
  }).logic({})
  assert.equal(surface.step(surface.initial({}), { input: { move: 1 } }).state.children.paddle.model, 1)
})

it("routes only ordinary child messages and rejects a different fixed clock", () => {
  class Fire extends Message.player("Fire") {}
  const controlled = Scene.define({ name: "Controlled", messages: [Fire] }).logic({
    update: { Fire: $ => $.model }
  })
  const parent = Scene.define({
    name: "Authority", messages: [Roll],
    children: () => ({ child: Scene.child(controlled, {}) })
  }).logic({ update: { Roll: $ => $.children.child.send(new Fire() as never) } })
  const state = parent.initial({})
  assert.throws(() => parent.step(state, { messages: [new Roll()] }), /Invalid child message/)
  assert.equal(parent.step(state).state.tick, 1)

  const slow = Scene.define({ name: "Slow", clock: Tick.fixed(5) }).logic({})
  const fast = Scene.define({
    name: "Fast", clock: Tick.fixed(30), children: () => ({ slow: Scene.child(slow, {}) })
  }).logic({})
  assert.throws(() => fast.initial({}), /Conflicting child clock/)
})
