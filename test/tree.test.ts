import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Action, Event, Scene, Session, Tick } from "arcadekit"

class Done extends Event.make("Done", { score: Schema.Int }) {}
class Finish extends Action.make("Finish", { events: [Done] }) {}
class Pause extends Action.make("Pause") {}
class Resume extends Action.make("Resume") {}

const Level = Scene.define({
  name: "Level", clock: Tick.fixed(30), model: Schema.Int, actions: [Finish]
}).make({
  init: () => 0,
  step: $ => $.model + 1,
  update: { Finish: $ => $.emit(new Done({ score: $.model })) }
})
const Menu = Scene.define({ name: "Menu" }).make({})
const Results = Scene.define({ name: "Results", props: Schema.Struct({ score: Schema.Int }) }).make({})
const Match = Scene.define({ name: "Match", actions: [Pause, Resume] }).make({
  initial: Scene.child(Level, {
    props: {},
    onEmit: { Done: ($, { score }) => $.run(Scene.replace(Results, { score })) }
  }),
  children: [Results, Menu],
  update: {
    Pause: $ => $.run(Scene.push(Menu, {})),
    Resume: $ => $.run(Scene.pop())
  }
})
const App = Scene.define({ name: "App" }).make({
  initial: Scene.child(Match, { props: {} })
})

it.effect("each parent owns its child stack and consumes emitted facts in the same boundary", () =>
  Effect.scoped(Effect.gen(function*() {
    const app = yield* Session.open(App, {})
    const before = yield* app.read(s => s.scenes.map(i => i.id))
    assert.equal(before.length, 3)
    yield* app.send(Match, new Pause())
    const paused = yield* app.step()
    assert.equal(paused.state.current.name, "Menu")
    assert.equal(paused.state.scenes[2]!.status, "paused")
    assert.equal(paused.state.scenes[1]!.status, "active")
    yield* app.send(Match, new Resume())
    const resumed = yield* app.step()
    assert.deepEqual(resumed.state.scenes.map(i => i.id), before)
    const ticket = yield* app.send(Level, new Finish())
    const after = yield* app.step()
    assert.equal((yield* ticket.awaitConfirmed)._tag, "Accepted")
    assert.equal(after.state.current.name, "Results")
    assert.deepEqual(after.state.current.state.props, { score: 1 })
    assert.deepEqual(after.state.scenes.slice(0, 2).map(i => i.id), before.slice(0, 2))
    assert.equal((yield* Effect.flip(app.send(Level, new Finish())))._tag, "Inactive")
  })))
