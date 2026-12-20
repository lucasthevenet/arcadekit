import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Event, Input, Message, Scene, Session, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Replay } from "arcadekit/replay"

class Fire extends Message.player("Fire") {}
class Shot extends Event.make("Shot", { slot: Schema.Int, aim: Schema.Finite }) {}
const scene = Scene.define({
  name: "Range", clock: Tick.fixed(20), model: Schema.Array(Schema.Finite),
  input: Input.layout({ aim: Input.axis() }), messages: [Fire], events: [Shot]
}).logic({
  init: () => [],
  update: {
    Fire: $ => $.emit(new Shot({ slot: $.player.slot, aim: $.player.input.aim }))
  },
  step($) {
    assert.equal($.input, $.players[0]!.input)
    return $.set($.players.map(p => p.input.aim))
  }
})

it.effect("binds queued and sampled commands once, preserving order and slot inputs through replay", () =>
  Effect.gen(function*() {
    const session = yield* Session.open(scene, {}, { players: 64 })
    assert.equal(session.player, session.players[0])
    const tape = yield* Replay.record(session)
    const last = yield* session.players[63]!.send(new Fire())
    const first = yield* session.player.send(new Fire())
    const frame = yield* session.step(Array.from({ length: 64 }, (_, slot) =>
      slot === 63 ? { input: { aim: 0.5 }, commands: [new Fire()] } : undefined))
    assert.deepEqual(frame.events, [
      new Shot({ slot: 63, aim: 0.5 }), new Shot({ slot: 0, aim: 0 }), new Shot({ slot: 63, aim: 0.5 })
    ])
    assert.equal(frame.receipts[0], yield* last.awaitConfirmed)
    assert.equal(frame.receipts[1], yield* first.awaitConfirmed)
    assert.equal(frame.receipts.length, 3)
    assert.equal(frame.players[63]!.commands.length, 2)
    assert.equal(frame.players[1]!.input.aim, 0)
    assert.ok(Object.isFrozen(frame.players[63]!.commands))
    const recording = yield* Replay.decode(Replay.encode(yield* tape.stop))
    const result = yield* Replay.seek(scene, recording, 1)
    assert.deepEqual(result.frame?.events, frame.events)
    assert.deepEqual(result.frame?.players, frame.players)
    assert.deepEqual((yield* Replay.verify(scene, recording)).state, frame.state)
  }))

it("freezes every layer of a sampled frame, including vector controls and command payloads", () => {
  class Aim extends Message.player("Aim", { input: { targets: Schema.Array(Schema.Int) } }) {}
  const range = Scene.define({
    name: "Aim", clock: Tick.fixed(30), model: Schema.Int,
    input: Input.layout({ move: Input.vector() }), messages: [Aim]
  }).logic({
    init: () => 0,
    update: { Aim: ($, message) => $.set($.model + message.targets.length) }
  })
  const batch = { input: { move: { x: 1, y: 0 } }, commands: [new Aim({ targets: [1] })] }
  const frame = range.step(range.initial({}), { players: [batch] })
  const sample = frame.players[0]!
  const command = sample.commands[0]!
  for (const part of [frame.players, sample, sample.input, sample.input.move, sample.commands, command, command.targets]) {
    assert.ok(Object.isFrozen(part))
  }
  assert.ok(!Object.isFrozen(batch.commands) && !Object.isFrozen(batch.input.move))
})

it("validates local frames, neutralizes absent slots and preserves slot zero shorthand", () => {
  const state = scene.initial({}, { players: 2 })
  const sample = { input: { aim: 0.5 }, commands: [] }
  assert.deepEqual(scene.step(state, { input: sample.input }).state.model, [0.5, 0])
  assert.throws(() => scene.step(state, { players: [sample], input: {} }), /either/)
  assert.throws(() => scene.step(state, { players: [sample, sample, sample] }), /count/)
  const forged = { ...sample, present: true }
  assert.throws(() => scene.step(state, { players: [forged] }), /Invalid player/)
  const roster = [state.players[0]!, { slot: 1, member: null, present: false }] as const
  assert.deepEqual(scene.step(state, { roster, players: [sample, sample] }).state.model, [0.5, 0])
  assert.throws(() => scene.step(state, { roster, players: [sample, { ...sample, commands: [new Fire()] }] }), /sender/)
})

it.effect("reconciles late controls and a command from slot 63 without packing scene controls", () =>
  Effect.gen(function*() {
    const game = Multiplayer.bind(Multiplayer.define(scene, { maxPlayers: 64, hashInterval: 1 }))
    const host = yield* Multiplayer.host(game, {}, { match: "range" })
    const player = yield* Multiplayer.client(game, "63", yield* host.snapshot("63"))
    const ticket = yield* player.player.send(new Fire())
    const sample = yield* player.step({ aim: 0.5 })
    yield* host.step()
    assert.equal((yield* host.receive("63", sample.packet)).rollback?.from, 1)
    yield* player.receive(yield* host.confirm())
    assert.equal((yield* ticket.awaitConfirmed).player.slot, 63)
    assert.equal(yield* player.checkpoint, yield* host.checkpoint)
    assert.deepEqual(yield* host.read(s => s.confirmed.model), [...Array(63).fill(0), 0.5])
  }))
