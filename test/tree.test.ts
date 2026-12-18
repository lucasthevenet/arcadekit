import { TestClock } from "effect/testing"
import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Action, Event, Scene, Session, Simulation, Tick } from "arcadekit"
import { Replay } from "arcadekit/replay"

class Done extends Event.make("Done", { score: Schema.Int }) {}
class Finish extends Action.make("Finish", { events: [Done] }) {}
class Pause extends Action.make("Pause") {}
class Resume extends Action.make("Resume") {}

const Level = Scene.define({
  name: "Level", clock: Tick.fixed(30), model: Schema.Int, actions: [Finish]
}).logic({
  init: () => 0,
  step: $ => $.model + 1,
  update: { Finish: $ => $.emit(new Done({ score: $.model })) }
})
const Menu = Scene.define({ name: "Menu" }).logic({})
const Results = Scene.define({ name: "Results", props: Schema.Struct({ score: Schema.Int }) }).logic({})
const Match = Scene.define({ name: "Match", actions: [Pause, Resume] }).logic({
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
const App = Scene.define({ name: "App" }).logic({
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

it.effect("nested overlays survive cold restore and replay retains child callbacks", () =>
  Effect.scoped(Effect.gen(function*() {
    const program = Simulation.fromScene(App)
    const live = yield* Session.open(program, {})
    const recorder = yield* Replay.record(live, { checkpointInterval: 2 })
    yield* live.send(Match, new Pause())
    yield* live.step()
    const saved = yield* live.checkpoint
    const corrupt = JSON.parse(saved)
    corrupt.layers[2].owner = 99999
    assert.equal((yield* Effect.flip(Session.restore(program, JSON.stringify(corrupt))))._tag, "InvalidCheckpoint")
    const copy = yield* Session.restore(program, saved)
    for (const app of [live, copy]) {
      yield* app.send(Match, new Resume())
      yield* app.step()
      yield* app.send(Level, new Finish())
      assert.equal((yield* app.step()).state.current.name, "Results")
    }
    assert.equal(yield* live.checkpoint, yield* copy.checkpoint)
    const recording = yield* Replay.decode(Replay.encode(yield* recorder.stop))
    assert.equal((yield* Replay.verify(program, recording)).checkpoint, yield* live.checkpoint)
    const branch = yield* Replay.branch(program, recording, 1)
    assert.equal(yield* branch.checkpoint, saved)
  })))

it.effect("hosted children have a single driver and replay confirmed facts without a new acquisition", () =>
  Effect.scoped(Effect.gen(function*() {
    const remote = yield* Session.open(Level, {})
    let joins = 0
    const App = Scene.define({ name: "Hosted" }).logic({
      initial: Scene.child(Level, {
        session: Effect.sync(() => { joins++; return remote }),
        onEmit: { Done: ($, { score }, child) => $.run(Scene.replace(Results, { score: score + child.model })) }
      }),
      children: [Results, Menu]
    })
    const game = Simulation.fromScene(App)
    const app = yield* Session.open(game, {})
    const recorder = yield* Replay.record(app)
    // This binding has no recovery handler. Only offline replay can restore it.
    assert.equal((yield* Effect.flip(Session.restore(game, yield* app.checkpoint)))._tag, "InvalidCheckpoint")
    yield* app.step()
    assert.equal(yield* remote.read(s => s.tick), 0)
    yield* remote.send(new Finish())
    yield* remote.step()
    yield* TestClock.adjust(1)
    assert.equal((yield* app.step()).state.current.name, "Results")
    const tape = yield* Replay.decode(Replay.encode(yield* recorder.stop))
    const replayed = yield* Replay.verify(game, tape)
    assert.equal(replayed.state.current.name, "Results")
    assert.deepEqual(replayed.state.current.state.props, { score: 1 })
    assert.equal(joins, 1)
    const unavailable = Scene.define({ name: "Unavailable" }).logic({
      initial: Scene.child(Level, { session: Effect.fail("NoSeat" as const) })
    })
    const reason: "NoSeat" = yield* Effect.flip(Session.open(unavailable, {}))
    assert.equal(reason, "NoSeat")
  })))

it.effect("cold restore refuses to silently drop a dynamic child's event handlers", () =>
  Effect.scoped(Effect.gen(function*() {
    const Root = Scene.define({ name: "Root", clock: Tick.fixed(30), actions: [Resume] }).logic({
      initial: Scene.child(Menu, { props: {} }),
      children: [Level],
      update: {
        Resume: $ => $.run(Scene.replace(Scene.child(Level, {
          props: {},
          onEmit: { Done: () => Scene.replace(Menu, {}) }
        })))
      }
    })
    const game = Simulation.fromScene(Root)
    const app = yield* Session.open(game, {})
    yield* app.send(Root, new Resume())
    assert.equal((yield* app.step()).state.current.name, "Level")
    assert.equal((yield* Effect.flip(Session.restore(game, yield* app.checkpoint)))._tag, "InvalidCheckpoint")
  })))

it.effect("a bound scene restores its own paused stack without registering its levels at the root", () =>
  Effect.scoped(Effect.gen(function*() {
    const Root = Scene.define({
      name: "Game", clock: Tick.fixed(30),
      children: () => ({ round: Scene.child(Match, { props: {} }) })
    }).logic({})
    const game = yield* Session.open(Root, {})
    const tape = yield* Replay.record(game)
    yield* game.send(Match, new Pause())
    yield* game.step()
    const checkpoint = yield* game.checkpoint
    const resumed = yield* Session.restore(Root, checkpoint)
    yield* resumed.send(Match, new Resume())
    assert.equal((yield* resumed.step()).state.current.name, "Level")
    assert.equal((yield* Replay.verify(Simulation.fromScene(Root), yield* tape.stop)).checkpoint, checkpoint)
  })))
