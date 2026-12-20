import { TestClock } from "effect/testing"
import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Message, Event, Scene, Session, Tick } from "arcadekit"
import { Replay } from "arcadekit/replay"

class Done extends Event.make("Done", { score: Schema.Int }) {}
class Scored extends Message.make("Scored", { input: { score: Schema.Int } }) {}
class Finish extends Message.make("Finish") {}
class Pause extends Message.make("Pause") {}
class Resume extends Message.make("Resume") {}

const Level = Scene.define({
  name: "Level", clock: Tick.fixed(30), model: Schema.Int, messages: [Finish],
  events: [Done]
}).logic({
  init: () => 0,
  step: $ => $.model + 1,
  update: { Finish: $ => $.emit(new Done({ score: $.model })) }
})
const Menu = Scene.define({ name: "Menu" }).logic({})
const Results = Scene.define({ name: "Results", props: Schema.Struct({ score: Schema.Int }) }).logic({})
const Match = Scene.define({
  name: "Match", clock: Level.spec.clock, messages: [Pause, Resume, Scored],
  model: Schema.Struct({ paused: Schema.Boolean, score: Schema.NullOr(Schema.Int) }),
  children: ({ model }) => ({
    level: model.score === null && Scene.child(Level, {
      props: {}, status: model.paused ? "paused" : "active",
      onEmit: { Done: ({ score }) => new Scored({ score }) }
    }),
    menu: model.paused && Scene.child(Menu, { props: {} }),
    results: model.score !== null && Scene.child(Results, { props: { score: model.score } })
  })
}).logic({
  init: () => ({ score: null, paused: false }),
  update: {
    Scored: ($, { score }) => $.set({ score, paused: false }),
    Pause: $ => $.evolve({ paused: true }), Resume: $ => $.evolve({ paused: false })
  }
})
const App = Scene.define({
  name: "App", clock: Match.spec.clock, children: () => ({ match: Scene.child(Match, { props: {} }) })
}).logic({})

it.effect("onEmit dispatches parent messages in order and skips undefined without duplicating receipts", () =>
  Effect.gen(function*() {
    class Started extends Event.make("Started") {}
    const Round = Scene.define({
      name: "Round", clock: Level.spec.clock, events: [Started, Done]
    }).logic({
      step: $ => $.emit(new Done({ score: 5 }), new Started(), new Done({ score: 3 }))
    })
    for (const round of [
      Scene.child(Round, { props: {}, onEmit: event => event._tag === "Done" ? new Scored({ score: event.score }) : undefined }),
      Scene.child(Round, { props: {}, onEmit: { Started: () => undefined, Done: ({ score }) => new Scored({ score }) } })
    ]) {
      const Scoreboard = Scene.define({
        name: "Scoreboard", clock: Round.spec.clock, model: Schema.Array(Schema.Int),
        messages: [Scored], children: () => ({ round })
      }).logic({
        init: () => [],
        step: $ => [...$.model, $.tick],
        update: { Scored: ($, { score }) => $.set([...$.model, score]) }
      })
      const session = yield* Session.open(Scoreboard, {})
      const recorder = yield* Replay.record(session)
      const tick = yield* session.step()
      const parent = tick.frames.find(f => f.name === "Scoreboard")!
      assert.deepEqual(parent.frame.state.model, [5, 3, 1])
      assert.deepEqual(parent.frame.state.model, Scoreboard.step(Scoreboard.initial({})).state.model)
      assert.deepEqual(parent.frame.receipts, [])
      assert.deepEqual(parent.frame.events, [])
      assert.equal((yield* Replay.verify(Scoreboard, yield* recorder.stop)).checkpoint, yield* session.checkpoint)
    }
  }))

it("looks up the child handler only when its event is emitted", () => {
  let reads = 0
  const level = Scene.child(Level, {
    props: {},
    onEmit: {
      get Done() {
        reads++
        return ({ score }: Done) => new Scored({ score })
      }
    }
  })
  assert.equal(reads, 0)
  assert.deepEqual(level.onEmit!(new Done({ score: 5 }), ""), new Scored({ score: 5 }))
  assert.equal(reads, 1)
})

it.effect("onEmit cannot inject an undeclared message or a player submission", () =>
  Effect.gen(function*() {
    class Press extends Message.player("Press") {}
    for (const message of [new Pause(), new Press()]) {
      const Parent = Scene.define({
        name: "Parent", clock: Level.spec.clock, messages: [Press],
        children: () => ({ level: Scene.child(Level, { props: {}, onEmit: () => message as never }) })
      }).logic({ update: { Press: $ => $.model } })
      const session = yield* Session.open(Parent, {})
      yield* session.send(Level, new Finish())
      const failure = yield* Effect.flip(session.step())
      assert.ok(failure instanceof Session.TickFailed)
      assert.match(String(failure.cause), /Invalid parent message from onEmit/)
    }
  }))

it.effect("each parent owns its children and consumes emitted facts in the same boundary", () =>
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
    assert.ok((yield* ticket.awaitConfirmed).tick > 0)
    assert.equal(after.state.current.name, "Results")
    assert.deepEqual(after.state.current.state.props, { score: 1 })
    assert.deepEqual(after.state.scenes.slice(0, 2).map(i => i.id), before.slice(0, 2))
    assert.equal((yield* Effect.flip(app.send(Level, new Finish())))._tag, "Inactive")
  })))

it.effect("nested overlays survive cold restore and replay retains child callbacks", () =>
  Effect.scoped(Effect.gen(function*() {
    const program = App
    const live = yield* Session.open(program, {})
    const recorder = yield* Replay.record(live, { checkpointInterval: 2 })
    yield* live.send(Match, new Pause())
    yield* live.step()
    const saved = yield* live.checkpoint
    const corrupt = JSON.parse(saved)
    corrupt.nodes[2].parentId = 99999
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

it.effect("hosted children use the latest onEmit and replay confirmed facts without a new acquisition", () =>
  Effect.scoped(Effect.gen(function*() {
    const remote = yield* Session.open(Level, {})
    let joins = 0
    const level = Scene.child(Level, { props: {} })
    const listening = Scene.child(Level, {
      props: {},
      onEmit: ({ score }) => new Scored({ score })
    })
    const App = Scene.define({
      name: "Hosted", clock: Level.spec.clock, messages: [Resume, Scored],
      model: Schema.Struct({ score: Schema.NullOr(Schema.Int), listening: Schema.Boolean }),
      children: ({ model }) => ({
        level: model.score === null && (model.listening ? listening : level),
        results: model.score !== null && Scene.child(Results, { props: { score: model.score } })
      })
    }).logic({
      init: () => ({ score: null, listening: false }),
      update: {
        Scored: ($, { score }) => $.evolve({ score }),
        Resume: $ => $.evolve({ listening: true }).run(level.join(Effect.sync(() => { joins++; return remote })))
      }
    })
    const game = App
    const app = yield* Session.open(game, {})
    const recorder = yield* Replay.record(app)
    yield* app.send(App, new Resume())
    yield* app.step()
    const local = yield* Session.restore(game, yield* app.checkpoint)
    assert.equal(yield* local.read(s => s.current.hosted), undefined)
    assert.equal(yield* remote.read(s => s.tick), 0)
    yield* remote.step()
    yield* remote.send(new Finish())
    yield* remote.step()
    yield* TestClock.adjust(1)
    assert.equal((yield* app.step()).state.current.name, "Results")
    const tape = yield* Replay.decode(Replay.encode(yield* recorder.stop))
    const replayed = yield* Replay.verify(game, tape)
    assert.equal(replayed.state.current.name, "Results")
    assert.deepEqual(replayed.state.current.state.props, { score: 1 })
    assert.equal(joins, 1)
  })))

it.effect("a failed join keeps the local child and reports the failure", () =>
  Effect.scoped(Effect.gen(function*() {
    const level = Scene.child(Level, { props: {} })
    const Root = Scene.define({
      name: "Root", clock: Level.spec.clock, messages: [Resume], children: () => ({ level })
    }).logic({ update: { Resume: $ => $.run(level.join(Effect.fail("NoSeat"))) } })
    const app = yield* Session.open(Root, {})
    const initial = yield* app.read(s => s.current.id)
    yield* app.send(Root, new Resume())
    const frame = yield* app.step()
    assert.equal(frame.state.current.id, initial)
    assert.equal(frame.state.lastTransition?._tag, "TransitionFailed")
  })))

it.effect("cold restore validates event handlers derived from the parent", () =>
  Effect.scoped(Effect.gen(function*() {
    const withHandler = (listen: boolean) => Scene.define({
      name: "Root", clock: Level.spec.clock, messages: [Resume, Pause], model: Schema.Boolean,
      children: ({ model }) => ({
        menu: !model && Scene.child(Menu, { props: {} }),
        level: model && Scene.child(Level, {
          props: {}, onEmit: listen ? () => new Pause() : undefined
        })
      })
    }).logic({ init: () => false, update: { Resume: $ => $.set(true), Pause: $ => $.set(false) } })
    const Root = withHandler(true)
    const app = yield* Session.open(Root, {})
    yield* app.send(Root, new Resume())
    assert.equal((yield* app.step()).state.current.name, "Level")
    const checkpoint = yield* app.checkpoint
    const copy = yield* Session.restore(Root, checkpoint)
    yield* copy.send(Level, new Finish())
    assert.equal((yield* copy.step()).state.current.name, "Menu")
    assert.equal((yield* Effect.flip(Session.restore(withHandler(false), checkpoint)))._tag, "InvalidCheckpoint")
  })))

it.effect("a bound scene restores its own paused children without registering its levels at the root", () =>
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
    assert.equal((yield* Replay.verify(Root, yield* tape.stop)).checkpoint, checkpoint)
  })))

it.effect("retains local slots in restored scenes and newly mounted children", () =>
  Effect.gen(function*() {
    const session = yield* Session.open(App, {}, { players: 2 })
    const copy = yield* Session.restore(App, yield* session.checkpoint)
    assert.deepEqual(yield* copy.read(s => s.scenes.map(i => i.state.players.length)), [2, 2, 2])
    yield* copy.send(Match, new Pause())
    const paused = yield* copy.step()
    assert.equal(paused.state.current.name, "Menu")
    assert.deepEqual(paused.state.current.state.players.map(p => p.slot), [0, 1])
  }))
