import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Event, Input, Message, Player, Scene, Session, Tick } from "arcadekit"
import { Phase, System, World } from "arcadekit/ecs"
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
    Fire($) {
      const sample = $.inputOf($.player.member)
      assert.equal(sample, $.player.input)
      return $.emit(new Shot({ slot: $.player.slot, aim: sample.aim }))
    }
  },
  step($) {
    assert.equal($.input, $.players[0]!.input)
    return $.set($.players.map(p => $.inputOf(p.member).aim))
  }
})

it("validates player IDs and preserves their string representation", () => {
  assert.throws(() => Player.Id.make(""))
  assert.throws(() => Player.Id.make("x".repeat(257)))
  const id = Schema.decodeUnknownSync(Player.Id)("alice")
  assert.equal(Schema.encodeSync(Player.Id)(id), "alice")
})

it.effect("a stored driver follows the member across slots, disconnects and restore, never a replacement", () =>
  Effect.gen(function*() {
    class Drive extends Message.player("Drive") {}
    const input = Input.layout({ move: Input.axis({ steps: 4 }), brake: Input.button(), aim: Input.vector() })
    const car = Scene.define({
      name: "Car", input, messages: [Drive, Player.RosterChanged],
      model: Schema.Struct({ driver: Schema.NullOr(Player.Id), x: Schema.Finite })
    }).logic({
      init: () => ({ driver: null, x: 0 }),
      update: {
        Drive: $ => $.evolve({ driver: $.player.member }),
        RosterChanged($, { changes }) {
          for (const { current } of changes) {
            const sample = $.inputOf(current.member)
            assert.equal(sample, current.present ? $.players[current.slot]!.input : input.neutral)
          }
          return $.model
        }
      },
      step($) {
        const controls = $.inputOf($.model.driver)
        assert.ok(Object.isFrozen(controls))
        assert.equal($.inputOf(undefined), input.neutral)
        assert.equal($.inputOf(Player.Id.make("unknown")), input.neutral)
        return $.evolve({ x: x => x + controls.move })
      }
    })
    const first = { slot: 0, member: Player.Id.make("alice"), present: true } as const
    const second = { slot: 1, member: Player.Id.make("bob"), present: true } as const
    const initial = car.initial({}, { players: [first, second] })
    const players = [-1, 0.6].map(move => ({ input: { ...input.neutral, move }, commands: [] }))
    assert.deepEqual(car.step(initial, { players }).state.model, { driver: null, x: 0 })
    const driving = car.step(initial, { players, messages: [{ player: { slot: 1 }, message: new Drive() }] }).state
    assert.deepEqual(driving.model, { driver: "bob", x: 0.5 })
    const saved = car.checkpoint(driving)
    const restored = yield* car.restore(saved)
    const absent = car.step(restored, { players, roster: [first, { ...second, present: false }] }).state
    assert.deepEqual(absent.model, driving.model)
    const resumed = car.step(absent, { players, roster: [first, second] }).state
    assert.equal(resumed.model.x, 1)
    const vacant = car.step(resumed, { players, roster: [first, { slot: 1, member: null, present: false }] }).state
    assert.equal(vacant.model.x, 1)
    const replacement = car.step(vacant, { players, roster: [first, { ...second, member: Player.Id.make("eve") }] })
    assert.deepEqual(replacement.state.model, resumed.model)
    const swapped = car.step(restored, { players, roster: [{ ...second, slot: 0 }, { ...first, slot: 1 }] })
    assert.equal(swapped.state.model.x, -0.5)
    assert.equal(car.checkpoint(restored), saved)
  }))

it("limits inputOf to the controls declared by each ECS system", () => {
  const input = Input.layout({ move: Input.axis() })
  const drive = System.define("Drive", { phase: Phase.motion, input }).make($ => {
    const sample = $.inputOf($.players[1]!.member)
    assert.equal(sample, $.players[1]!.input)
    assert.deepEqual(sample, { move: -1 })
    assert.equal($.inputOf(null), input.neutral)
  })
  const observe = System.define("Observe", { phase: Phase.motion }).make($ => {
    assert.deepEqual($.inputOf($.players[1]!.member), {})
    assert.deepEqual($.inputOf(null), {})
  })
  const race = Scene.define({
    name: "Race", clock: Tick.fixed(30), input: Input.layout({ move: Input.axis(), sprint: Input.button() }),
    world: World.define({ components: [], systems: [drive, observe] })
  }).logic({})
  race.step(race.initial({}, { players: 2 }), { players: [undefined, { input: { move: -1, sprint: true }, commands: [] }] })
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
