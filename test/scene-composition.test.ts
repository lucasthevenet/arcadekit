import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema, Stream } from "effect"
import { Event, Input, Message, Policy, Scene, Session } from "arcadekit"
import { Command, Subscription } from "arcadekit/commands"
import { Multiplayer } from "arcadekit/multiplayer"
import { Replay } from "arcadekit/replay"

class Add extends Message.make("Add") {}
class Added extends Event.make("Added") {}
class Boost extends Message.player("Boost") {}
const axis = Input.layout({ move: Input.axis() })
const Runner = Scene.define({
  name: "Runner", input: axis, model: Schema.Number, messages: [Add], events: [Added]
}).logic({
  init: ({ random }) => random(),
  update: { Add: $ => $.set($.model + 1).emit(new Added()) },
  step: $ => $.model + $.input.move
})
const Badge = Scene.define({ name: "Badge", model: Schema.Int }).logic({
  init: () => 0, step: $ => $.model + 1
})
const Race = Scene.define({
  name: "Race", input: axis, model: Schema.Boolean, messages: [Boost],
  children: ({ roster, model }) => ({
    runners: Scene.childMany(Runner, { keys: roster.members, input: (frame, key) => frame.inputOf(key) }),
    badge: model && Scene.child(Badge, {})
  })
}).logic({
  init: () => false,
  update: { Boost: $ => $.children.runners.send($.player.member, new Add()).set(true) }
})

it.effect("one selector gives direct, session and replay steps the same keyed and conditional children", () =>
  Effect.gen(function*() {
    const options = { seed: 91, players: 2 }
    const session = yield* Session.open(Race, {}, options)
    assert.equal(session.scene, Race)
    assert.deepEqual(yield* session.read(s => s.children), Race.initial({}, options).children)
    const tape = yield* Replay.record(session)
    const input = [{ input: { move: 1 }, commands: [] }, { input: { move: -1 }, commands: [new Boost()] }]
    const first = yield* session.step(input)
    const direct = Race.step(Race.initial({}, options), { players: input })
    assert.equal(Race.checkpoint(first.state), Race.checkpoint(direct.state))
    assert.deepEqual(first.childEvents, direct.childEvents)
    assert.deepEqual(first.childEvents?.[0]?.path, [{ name: "runners", key: "1" }])
    assert.deepEqual(first.state.scenes.map(s => [s.name, s.childKey]),
      [["Race", undefined], ["Runner", "0"], ["Runner", "1"], ["Badge", undefined]])
    assert.equal(first.state.children.badge?.tick, 0)
    const ticket = yield* session.players[1]!.send(new Boost())
    const next = yield* session.step({ move: 0.5 })
    assert.equal((yield* ticket.awaitConfirmed).player.slot, 1)
    assert.equal(next.state.children.badge?.model, 1)
    assert.equal(next.state.children.runners["0"]!.model, first.state.children.runners["0"]!.model + 0.5)
    assert.equal(next.state.children.runners["1"]!.model, first.state.children.runners["1"]!.model + 1)
    const point = yield* Replay.verify(Race, yield* tape.stop)
    assert.equal(Race.checkpoint(point.state), Race.checkpoint(next.state))
    const copy = yield* Session.restore(Race, point.checkpoint)
    assert.deepEqual((yield* session.step()).state.children, (yield* copy.step()).state.children)
  }))

it.effect("a corrected prediction never mounts, confirmed work runs once, and replay stays offline", () =>
  Effect.gen(function*() {
    const calls: string[] = []
    function lease(label: string) {
      return Effect.acquireRelease(Effect.sync(() => { calls.push("+" + label) }), () => Effect.sync(() => { calls.push("-" + label) }))
    }
    class Pulse extends Event.make("Pulse") {}
    const Leaf = Scene.define({ name: "Leaf", events: [Pulse] }).logic({
      step: $ => $.emit(new Pulse()).run(Command.make("pulse", Effect.sync(() => { calls.push("command") }))),
      subscriptions: () => [Subscription.make("watch", Stream.unwrap(Effect.as(lease("watch"), Stream.never)))]
    })
    const page = Leaf.pipe(Scene.withPreparation(Scene.resources(Leaf, () => lease("resource"))))
    const Root = Scene.define({
      name: "Root", model: Schema.Boolean, input: Input.layout({ hide: Input.button() }),
      children: ({ model }) => ({ page: model && Scene.child(page, {}) })
    }).logic({ init: () => false, step: $ => !$.input.hide }).pipe(
      Scene.withPolicy(Policy.on(Leaf, Pulse).make(({ confirmation }) => Effect.sync(() => { calls.push("policy " + confirmation.tick) })))
    )
    const rules = Multiplayer.bind(Multiplayer.rollback(Root, { maxPlayers: 1 }))
    const host = yield* Multiplayer.host(rules, {}, { match: "correct" })
    const tape = yield* Replay.record(host)
    const peer = yield* Multiplayer.client(rules, "0", yield* host.snapshot("0"))
    const first = yield* peer.step({ hide: true })
    yield* host.step()
    assert.ok(yield* host.read(s => s.predicted.children.page))
    assert.equal((yield* host.receive("0", first.packet)).rollback?.from, 1)
    yield* peer.receive(yield* host.confirm())
    assert.deepEqual(calls, [])
    const show = yield* peer.step({ hide: false })
    yield* host.receive("0", show.packet)
    yield* host.step()
    yield* host.step()
    assert.deepEqual(calls, [])
    yield* peer.receive(yield* host.confirm())
    yield* Effect.yieldNow
    assert.deepEqual(calls, ["+resource", "+watch"])
    yield* peer.receive(yield* host.confirm())
    yield* Effect.yieldNow
    assert.deepEqual(calls.slice(2).sort(), ["command", "policy 3"])
    const hide = yield* peer.step({ hide: true })
    yield* host.receive("0", hide.packet)
    yield* host.step()
    yield* peer.receive(yield* host.confirm())
    yield* Effect.yieldNow
    assert.equal(calls.filter(s => s === "-resource").length, 1)
    assert.equal(calls.filter(s => s === "-watch").length, 1)
    assert.equal(calls.filter(s => s === "policy 4").length, 1)
    const before = [...calls]
    const recording = yield* tape.stop
    const point = yield* Replay.verify(Root, recording)
    assert.equal(point.checkpoint, yield* peer.checkpoint)
    const branch = yield* Replay.branch(Root, recording, 2)
    assert.equal((yield* branch.step()).state.children.page?.tick, 1)
    assert.deepEqual(calls, before)
  }))

it.effect("keyed children keep their scope across pauses, release removed keys and expose prepared state on entry", () =>
  Effect.gen(function*() {
    const calls: string[] = []
    const Piece = Scene.define({
      name: "Piece", props: Schema.Struct({ id: Schema.String }), prepared: Schema.Int, model: Schema.Int
    }).logic({ init: $ => $.prepared, step: $ => $.model + 1 })
    const piece = Piece.pipe(Scene.withPrepared(7), Scene.withPreparation(Scene.resources(Piece, ({ props }) =>
      Effect.acquireRelease(Effect.sync(() => { calls.push("+" + props.id) }), () => Effect.sync(() => { calls.push("-" + props.id) }))
    )))
    const Board = Scene.define({
      name: "Board", model: Schema.Int,
      children: ({ model }) => ({
        pieces: Scene.childMany(piece, {
          keys: model === 0 ? ["a", "b"] : ["b"], props: id => ({ id }),
          status: () => model === 1 ? "paused" : "active"
        })
      })
    }).logic({ init: () => 0, step: $ => $.model + 1 })
    const board = Board.pipe(Scene.withPreparation(Scene.resources(Board, state =>
      Effect.sync(() => { calls.push("board " + state.children.pieces.b!.model) })
    )))
    const local = yield* Session.open(board, {})
    const start = yield* local.read(s => s.scenes.at(-1)!.id)
    const first = yield* local.step()
    assert.equal(first.state.scenes.at(-1)!.id, start)
    assert.equal(first.state.scenes.at(-1)!.status, "paused")
    assert.deepEqual(Object.keys(first.state.children.pieces), ["b"])
    const paused = yield* local.step()
    assert.equal(paused.state.children.pieces.b!.model, 8)
    const resumed = yield* local.step()
    assert.equal(resumed.state.children.pieces.b!.model, 9)
    yield* local.stop
    assert.deepEqual(calls, ["+a", "+b", "board 7", "-a", "-b"])
    calls.length = 0
    const rules = Multiplayer.bind(Multiplayer.rollback(board, { maxPlayers: 1 }))
    const host = yield* Multiplayer.host(rules, {}, { match: "scopes" })
    yield* host.step()
    assert.deepEqual(calls, ["+a", "+b", "board 7"])
    yield* host.confirm()
    assert.equal(calls.at(-1), "-a")
    yield* host.step()
    yield* host.confirm()
    yield* host.step()
    yield* host.confirm()
    assert.equal(yield* host.read(s => s.confirmed.children.pieces.b!.model), 9)
    yield* host.stop
    assert.deepEqual(calls, ["+a", "+b", "board 7", "-a", "-b"])
  }))
