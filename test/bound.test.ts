import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Deferred, Effect, Schema } from "effect"
import { Action, Event, Policy, Scene, Session, Simulation, Tick } from "arcadekit"
import { Replay } from "arcadekit/replay"

class Select extends Action.make("Select", { input: { key: Schema.NullOr(Schema.String) } }) {}
class Start extends Action.make("Start") {}
class Cancel extends Action.make("Cancel") {}
class Tap extends Action.player("Tap") {}
const Track = Scene.define({
  name: "Track", clock: Tick.fixed(60), actions: [Tap], model: Schema.Int
}).logic({ init: () => 0, update: { Tap: $ => $.set($.model + 1) } })

it.effect("a conditional child survives unchanged keys and restores and replays without a registry", () =>
  Effect.scoped(Effect.gen(function*() {
    const Menu = Scene.define({
      name: "Menu", actions: [Select], model: Schema.Struct({ run: Schema.NullOr(Schema.String) }),
      children: ({ model }) => ({
        race: model.run !== null && Scene.child(Track, { key: model.run, props: {} })
      })
    }).logic({
      init: () => ({ run: null }),
      update: { Select: ($, { key }) => $.set({ run: key }) }
    })
    const game = yield* Session.open(Menu, {})
    const tape = yield* Replay.record(game)
    const select = (key: string | null) => Effect.andThen(game.send(Menu, new Select({ key })), game.step())
    const a = (yield* select("a")).state.current
    assert.equal(a.childName, "race")
    yield* game.player(Track, { instance: a.id }).send(new Tap())
    const retained = (yield* select("a")).state.current
    assert.equal(retained.id, a.id)
    assert.equal(retained.state.model, 1)
    const checkpoint = yield* game.checkpoint
    const restored = yield* Session.restore(Menu, checkpoint)
    assert.equal(yield* restored.checkpoint, checkpoint)
    const forged = JSON.parse(checkpoint)
    forged.layers[1].members[0].bound.key = "b"
    assert.equal(yield* Effect.isFailure(Session.restore(Menu, JSON.stringify(forged))), true)
    const next = (yield* select("b")).state.current
    assert.notEqual(next.id, a.id)
    assert.equal(next.state.model, 0)
    assert.equal((yield* select(null)).state.current.name, "Menu")
    const replay = yield* Replay.verify(Simulation.fromScene(Menu), yield* tape.stop)
    assert.equal(replay.state.scenes.length, 1)
  })))

it.effect("two bindings of one scene can join independently and retain their input addresses", () =>
  Effect.scoped(Effect.gen(function*() {
    const left = Scene.child(Track, { props: {} })
    const right = Scene.child(Track, { props: {} })
    const ready = yield* Deferred.make<void>()
    const game = Scene.define({
      name: "Split", actions: [Start, Cancel], children: () => ({ left, right })
    }).logic({
      update: {
        Start: $ => $.run(left.join(Effect.andThen(Deferred.await(ready), Session.open(Track, {}))),
          right.join(Effect.never)),
        Cancel: $ => $.run(right.cancelJoin())
      }
    })
    const match = yield* Session.open(game, {})
    const tape = yield* Replay.record(match)
    const initial = yield* match.read(s => s.scenes)
    const id = initial[2]!.id
    yield* match.player(Track, { instance: id }).send(new Tap())
    yield* match.send(game, new Start())
    const pending = (yield* match.step()).state.scenes
    assert.ok(pending[1]!.pending && pending[2]!.pending)
    assert.notEqual(pending[1]!.pending, pending[2]!.pending)
    yield* Deferred.succeed(ready, undefined)
    yield* Effect.yieldNow
    const joined = (yield* match.step()).state.scenes
    assert.equal(joined[1]!.hosted, true)
    assert.equal(joined[1]!.childName, "left")
    assert.equal(joined[2]!.id, id)
    assert.equal(joined[2]!.state.model, 1)
    assert.ok(joined[2]!.pending)
    yield* match.send(game, new Cancel())
    const state = (yield* match.step()).state
    assert.equal(state.pending, undefined)
    assert.equal(state.scenes[1]!.hosted, true)
    const replay = yield* Replay.verify(Simulation.fromScene(game), yield* tape.stop)
    assert.equal(replay.state.scenes[1]!.hosted, true)
    const restored = yield* Session.restore(game, yield* match.checkpoint)
    const local = yield* restored.read(s => s.scenes)
    assert.equal(local[1]!.hosted, undefined)
    assert.equal(local[2]!.id, id)
    assert.equal(local[2]!.state.model, 1)
  })))

it.effect("a conditional child owns its preparation, resources and confirmed policies without a registry", () =>
  Effect.scoped(Effect.gen(function*() {
    class Collected extends Event.make("Collected", { value: Schema.Int }) {}
    class Take extends Action.make("Take", { events: [Collected] }) {}
    const Item = Scene.define({
      name: "Item", actions: [Take], model: Schema.Int, prepared: Schema.Int
    }).logic({
      init: $ => $.prepared,
      update: { Take: $ => $.emit(new Collected({ value: $.model })) }
    })
    const Root = Scene.define({
      name: "Root", actions: [Select], model: Schema.Struct({ key: Schema.NullOr(Schema.String) }),
      children: ({ model }) => ({ item: model.key !== null && Scene.child(Item, { props: {}, key: model.key }) })
    }).logic({ init: () => ({ key: null }), update: { Select: ($, { key }) => $.set({ key }) } })
    let opened = 0
    let loads = 0
    const confirmed = yield* Deferred.make<number>()
    const game = Simulation.fromScene(Root).pipe(
      Simulation.withPreparation(Scene.prepare(Item, Effect.sync(() => { loads++; return 4 }))),
      Simulation.withPreparation(Scene.resources(Item, () => Effect.acquireRelease(
        Effect.sync(() => { opened++ }), () => Effect.sync(() => { opened-- })
      ))),
      Simulation.withPolicy(Policy.on(Item, Collected).make(({ event }) => Deferred.succeed(confirmed, event.value)))
    )
    const match = yield* Session.open(game, {})
    const recorder = yield* Replay.record(match)
    yield* match.send(Root, new Select({ key: "blue" }))
    yield* match.step()
    assert.equal(opened, 1)
    yield* match.send(Item, new Take())
    yield* match.step()
    assert.equal(yield* Deferred.await(confirmed), 4)
    yield* match.send(Root, new Select({ key: null }))
    yield* match.step()
    assert.equal(opened, 0)
    const recording = yield* recorder.stop
    yield* Replay.verify(game, recording)
    const alternate = yield* Replay.branch(game, recording, 0, { prepare: { Item: () => 7 } })
    yield* alternate.send(Root, new Select({ key: "other" }))
    assert.equal((yield* alternate.step()).state.current.state.model, 7)
    assert.equal(loads, 1)
    assert.equal(opened, 0)
  })))
