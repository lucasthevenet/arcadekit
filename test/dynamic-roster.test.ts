import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Message, Input, Scene, Tick } from "arcadekit"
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
