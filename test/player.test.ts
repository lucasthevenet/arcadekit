import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Action, Event, Simulation, Session, Rejection, Scene, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Replay } from "arcadekit/replay"

class Scored extends Event.make("Scored", { slot: Schema.Int }) {}
class Empty extends Rejection.make("Empty") {}
class Boost extends Action.player("Boost", { events: [Scored], rejects: [Empty] }) {}
class Reset extends Action.make("Reset") {}
const Arena = Scene.define({
  name: "Arena", clock: Tick.fixed(20), model: Schema.Array(Schema.Int), actions: [Boost, Reset]
}).logic({
  init: () => [],
  decide: {
    Boost: ({ model, player }) => model.includes(player.slot) ? new Empty() : [new Scored(player)],
    Reset: () => []
  },
  evolve: { Scored: (model, event) => [...model, event.slot] }
})
const arena = Simulation.fromScene(Arena)
const online = Multiplayer.bind(Multiplayer.define(arena, { maxPlayers: 2, input: {} }), ["red", "blue"])

it.effect("local and online player handles use the same declarations and sender-aware replay", () =>
  Effect.gen(function*() {
    const local = yield* Session.open(arena, {})
    const zero = yield* local.player.send(new Boost())
    yield* local.step()
    assert.equal((yield* zero.awaitConfirmed).player.slot, 0)
    const host = yield* Multiplayer.host(online, {}, { match: "m" })
    const recording = yield* Replay.record(host)
    const red = yield* Multiplayer.client(online, "red", yield* host.snapshot("red"))
    const blue = yield* Multiplayer.client(online, "blue", yield* host.snapshot("blue"))
    const first = yield* red.player.send(new Boost())
    const second = yield* blue.player.send(new Boost())
    const refused = yield* blue.player.send(new Boost())
    const packet = (yield* blue.step()).packet
    const raw = JSON.parse(packet)
    assert.deepEqual(raw.commands[0].value, { _tag: "Boost" })
    for (const value of [{ _tag: "Reset" }, { _tag: "Boost", player: 0 }, { _tag: "Boost", slot: 0 }]) {
      raw.commands[0].value = value
      assert.ok((yield* Effect.flip(host.receive("blue", JSON.stringify(raw)))) instanceof Multiplayer.InvalidPacket)
    }
    yield* host.receive("blue", packet)
    yield* host.receive("red", (yield* red.step()).packet)
    yield* host.step()
    const frame = yield* host.confirm()
    yield* red.receive(frame)
    yield* blue.receive(frame)
    assert.deepEqual(yield* first.awaitConfirmed, yield* zero.awaitConfirmed)
    assert.equal((yield* second.awaitConfirmed).player.slot, 1)
    const outcome = yield* refused.awaitConfirmed
    assert.ok(outcome._tag === "Rejected" && outcome.reason instanceof Empty)
    const tape = yield* Replay.decode(Replay.encode(yield* recording.stop))
    assert.deepEqual((yield* Replay.verify(arena, tape)).state.model, [0, 1])
    assert.deepEqual((yield* Replay.seek(arena, tape, 1)).state.model, [0, 1])
    const branch = yield* Replay.branch(arena, tape, 1)
    assert.equal(yield* branch.checkpoint, yield* host.checkpoint)
  }))

it("the pure tick rejects missing or forged dispatch context", () => {
  const state = Arena.initial({})
  // @ts-expect-error dispatches must bind a player
  assert.throws(() => Arena.step(state, { actions: [new Boost()] }), /sender/)
  // @ts-expect-error trusted actions carry no player identity
  assert.throws(() => Arena.step(state, { actions: [{ player: { slot: 0 }, action: new Reset() }] }), /sender/)
})
