import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Exit, Fiber, Schema, Scope } from "effect"
import { Message, Player, Scene, Session, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Replica } from "arcadekit/replication"
import { Seats, ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"

class PlayCard extends Message.player("PlayCard") {}
const Hand = Schema.Array(Schema.String)
const DuelView = Replica.define({
  name: "Duel", version: 1, messages: [PlayCard],
  shared: Schema.Int, owner: Hand
})

const Duel = Scene.define({
  name: "Duel", clock: Tick.fixed(10), messages: [PlayCard, Player.RosterChanged],
  model: Schema.Struct({ played: Schema.Int, hands: Schema.Record(Schema.String, Hand), deck: Hand })
}).logic({
  init: ({ roster }) => ({
    played: 0, deck: ["secret draw"],
    hands: Object.fromEntries(roster.members.map(member => [member, ["private card " + roster.get(member)!.slot]]))
  }),
  update: {
    RosterChanged: $ => $.model,
    PlayCard($) {
      const id = $.player.member
      const hand = $.model.hands[id]
      if (!hand?.length) return $.model
      return $.evolve({ played: n => n + 1, hands: hands => ({ ...hands, [id]: hand.slice(1) }) })
    }
  }
})
const online = Multiplayer.rollback(Duel, { maxPlayers: 2 })
const view = DuelView.make({
  scene: Duel,
  shared: ({ model }) => model.played,
  owner: ({ model }, { member }) => model.hands[member] ?? []
})

it.effect("seats precede the match and private views expose only the confirmed member's hand", () =>
  Effect.gen(function*() {
    const seats = yield* Seats.make(["left", "right"])
    const alice = yield* seats.claim("left")
    const bob = yield* seats.claim("right")
    const match = yield* ServerHost.open(online, {}, { seats, match: "cards", replication: view })
    assert.deepEqual(yield* match.read(s => s.confirmed.players.map(p => p.member)), [alice.id, bob.id])
    const [a, senderA] = yield* Transport.pair()
    const [b, senderB] = yield* Transport.pair()
    const [spectator, feed] = yield* Transport.pair()
    yield* Effect.forkScoped(match.serve(alice, senderA), { startImmediately: true })
    yield* Effect.forkScoped(match.serve(bob, senderB), { startImmediately: true })
    yield* match.advance
    yield* Effect.forkScoped(match.spectate(feed))
    const packets: string[] = []
    const reader = yield* Replica.player(DuelView, Multiplayer.bind(online, seats.players), "left", {
      ...a, receive: a.receive.pipe(Effect.tap(packet => Effect.sync(() => { packets.push(packet) })))
    })
    const left = packets[0]!, right = yield* b.receive, publicPacket = yield* spectator.receive
    assert.doesNotMatch([left, right, publicPacket].join(""), /checkpoint|secret draw|hands|randomSeed/)
    assert.doesNotMatch(left, /private card 1/)
    assert.doesNotMatch(right, /private card 0/)
    assert.doesNotMatch(publicPacket, /private card|owner/)
    assert.deepEqual(reader.latest.owner, ["private card 0"])
    assert.deepEqual(reader.latest.entities, [])
    const visitor = Replica.receiver(DuelView, { player: null })
    visitor.receive(publicPacket)
    assert.equal(visitor.latest?.owner, undefined)
    const rightClient = Replica.receiver(DuelView, { player: "right" })
    rightClient.receive(right)
    assert.deepEqual(rightClient.latest?.owner, ["private card 1"])
    yield* reader.send(2, {}, [new PlayCard()])
    while (!(yield* match.stats).peers.some(peer => peer.player === "left" && peer.received > 0)) yield* Effect.yieldNow
    yield* match.advance
    const next = yield* reader.next
    assert.equal(next.shared, 1)
    assert.deepEqual(next.owner, [])
    rightClient.receive(yield* b.receive)
    assert.deepEqual(rightClient.latest?.owner, ["private card 1"])
    const update = yield* spectator.receive
    assert.doesNotMatch(update, /private card|secret draw|owner|PlayCard/)
    visitor.receive(update)
    assert.equal(visitor.latest?.shared, 1)
    yield* match.stop
  }))

it.effect("scoped seats outlive a round, reject copied handles and can be reissued after release", () =>
  Effect.gen(function*() {
    const seats = yield* Seats.make(["left", "right"])
    const scope = yield* Scope.make()
    const alice = yield* seats.claim("left").pipe(Scope.provide(scope))
    const first = yield* ServerHost.open(online, {}, { seats, match: "one", replication: view })
    const clash = yield* Effect.flip(ServerHost.open(online, {}, { seats, match: "two" }))
    assert.ok(clash instanceof Multiplayer.InvalidPacket)
    assert.ok((yield* Effect.flip(first.claim({ player: "left" }))) instanceof Seats.ClaimRejected)
    const [copy, wire] = yield* Transport.pair()
    assert.ok((yield* Effect.flip(first.serve({ ...alice }, copy))) instanceof Session.Closed)
    assert.equal((yield* Effect.flip(wire.receive)).reason, "closed")
    const [waiting] = yield* Transport.pair()
    const pending = yield* Effect.forkScoped(first.serve(alice, waiting), { startImmediately: true })
    yield* first.stop
    yield* Fiber.join(pending)
    const second = yield* ServerHost.open(online, {}, { seats, match: "two", replication: view })
    const [peer, remote] = yield* Transport.pair()
    const connected = yield* Effect.forkScoped(second.serve(alice, peer), { startImmediately: true })
    yield* second.advance
    assert.match(yield* remote.receive, /private card 0/)
    yield* Scope.close(scope, Exit.void)
    yield* Fiber.join(connected)
    const replacement = yield* seats.claim("left")
    assert.notEqual(replacement.id, alice.id)
    const [stale] = yield* Transport.pair()
    assert.ok((yield* Effect.flip(second.serve(alice, stale))) instanceof Session.Closed)
    const [fresh, remote2] = yield* Transport.pair()
    yield* Effect.forkScoped(second.serve(replacement, fresh), { startImmediately: true })
    yield* second.advance
    assert.doesNotMatch(yield* remote2.receive, /private card 0/)
  }))

it("a private publisher cannot follow a replacement into a new hand", () => {
  const rules = Multiplayer.bind(online, ["left", "right"])
  const encoder = view.bind(rules).open("cards", "left")
  const state = Duel.initial({}, { players: 2 })
  assert.ok(encoder.snapshot(state))
  const next = Duel.step(state, { roster: [{ slot: 0, member: Player.Id.make("new"), present: true }, state.players[1]!] })
  assert.throws(() => encoder.snapshot(next.state), Replica.Failure)
})

it.effect("a public contract cannot silently omit an authorized command", () =>
  Effect.gen(function*() {
    const incomplete = Replica.define({ name: "Duel", version: 1, messages: [], shared: Schema.Int })
    const failed = yield* Effect.flip(ServerHost.open(online, {}, {
      players: ["left", "right"], match: "invalid",
      replication: incomplete.make({ shared: ({ model }) => model.played })
    }))
    assert.ok(failed instanceof Multiplayer.InvalidPacket)
  }))
