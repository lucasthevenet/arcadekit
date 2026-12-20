import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Event, Message, Input, Player, Scene, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"

class Earn extends Message.player("Earn") {}
const arena = Scene.define({
  name: "Arena", clock: Tick.fixed(20),
  model: Schema.Struct({
    inventory: Schema.Array(Schema.String), distance: Schema.Number
  }),
  input: { move: Input.axis() }, messages: [Earn]
}).logic({
  init: ({ players }) => ({ inventory: players.map(() => ""), distance: 0 }),
  update: {
    Earn: $ => $.evolve({ inventory: items =>
      items.map((item, i) => i === $.player.slot ? "prize-" + $.player.member : item) })
  },
  step: $ => $.evolve({ distance: n => n + $.input.move })
})
const rules = Multiplayer.bind(Multiplayer.define(arena, {
  maxPlayers: 2, hashInterval: 1, input: { move: Input.axis() }, controls: ({ seats }) => ({ move: seats[1]!.move })
}), ["left", "right"])

it("validates membership, forbids absent senders and installs the roster before messages", () => {
  const initial = arena.initial({}, { players: 2 })
  const vacant = { slot: 1, member: null, present: false } as const
  const first = initial.players[0]!
  const waiting = arena.step(initial, { roster: [first, vacant] }).state
  const messages = [{ player: { slot: 1 }, message: new Earn() }]
  assert.throws(() => arena.step(waiting, { messages }), /Invalid sender/)
  assert.throws(() => arena.step(waiting, { roster: [first] }), /slot count/)
  // @ts-expect-error A vacant slot can never be present, including for JavaScript callers.
  assert.throws(() => arena.step(waiting, { roster: [first, { ...vacant, present: true }] }))
  assert.throws(() => arena.step(waiting, { roster: [first, { ...first, slot: 1 }] }))
  assert.throws(() => arena.step(waiting, { roster: [vacant, first] }))
  const joined = arena.step(waiting, { roster: [first, { slot: 1, member: "new", present: true }], messages })
  assert.ok(Object.isFrozen(joined.state.players[1]))
  assert.equal(joined.state.model.inventory[1], "prize-new")
  assert.equal(arena.step(joined.state, { roster: [...joined.state.players] }).roster, undefined)
})

it.effect("a player cannot put a membership change in an input packet", () =>
  Effect.gen(function*() {
    const host = yield* Multiplayer.host(rules, {}, { match: "authority" })
    const left = yield* Multiplayer.client(rules, "left", yield* host.snapshot("left"))
    const { packet } = yield* left.step()
    const roster = [{ slot: 0, member: "fake", present: true }, { slot: 1, member: null, present: false }]
    const forged = JSON.stringify({ ...JSON.parse(packet), roster })
    assert.equal((yield* Effect.flip(host.receive("left", forged)))._tag, "InvalidPacket")
    yield* host.receive("left", packet)
    const { frame } = yield* host.step()
    assert.equal(frame.roster, undefined)
    assert.deepEqual(frame.state.players.map(p => p.member), ["0", "1"])
  }))

it("allocates decimal slot labels up to capacity", () => {
  const match = Multiplayer.bind(Multiplayer.define(arena, { maxPlayers: 64, input: {} }))
  assert.equal(match.players.length, 64)
  assert.equal(match.players[63], "63")
})

class Start extends Message.make("Start") {}
class SeatsChanged extends Event.make("SeatsChanged", { slots: Schema.Array(Schema.Int) }) {}
const lobby = Scene.define({
  name: "Lobby", clock: Tick.fixed(20), model: Schema.Array(Schema.String),
  messages: [Player.RosterChanged, Start], events: [SeatsChanged]
}).logic({
  init($) {
    $.after("start", 1, new Start())
    return []
  },
  update: {
    RosterChanged($, { changes }) {
      const slots = changes.map(({ slot, previous, current }) => {
        assert.equal($.players[slot]!.member, current.member)
        assert.equal(previous.slot, slot)
        return slot
      })
      return $.set([...$.model, "roster"]).emit(new SeatsChanged({ slots }))
    },
    Start: $ => $.set([...$.model, "start"])
  }
})

it.effect("derives one ordered roster notification before due timers without a receipt or a synthetic join", () =>
  Effect.gen(function*() {
    const initial = lobby.initial({}, { players: 3 })
    const roster = [
      { slot: 0, member: "0", present: false }, initial.players[1]!,
      { slot: 2, member: "replacement", present: true }
    ] as const
    const frame = lobby.step(initial, { roster, messages: [new Start()] })
    assert.deepEqual(frame.events, [new SeatsChanged({ slots: [0, 2] })])
    assert.deepEqual(frame.state.model, ["roster", "start", "start"])
    assert.equal(frame.receipts.length, 1)
    assert.equal(frame.scheduled.length, 1)
    const restored = yield* lobby.restore(lobby.checkpoint(frame.state))
    assert.deepEqual(lobby.step(restored, { roster }).events, [])
    const forged = new Player.RosterChanged({ changes: [{ slot: 0, previous: initial.players[0]!, current: roster[0] }] })
    assert.equal((yield* Effect.flip(lobby.decodeMessage(forged)))._tag, "InvalidMessage")
    // @ts-expect-error engine messages can only originate from the simulation
    assert.throws(() => lobby.step(restored, { messages: [forged] }), /Invalid message/)
    // @ts-expect-error an engine notification is never a local submission
    assert.throws(() => lobby.local(forged), /engine message/)
  }))
