import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Exit, Fiber, Schema, Scope } from "effect"
import { Event, Message, Player, Scene, Session, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { ServerHost } from "arcadekit/server"
import { Replay } from "arcadekit/replay"
import { Transport } from "arcadekit/transport"

class Joined extends Event.make("Joined", { id: Schema.String }) {}
class Fire extends Message.player("Fire") {}
const arena = Scene.define({
  name: "Battle", clock: Tick.fixed(20), model: Schema.Array(Schema.String),
  messages: [Player.RosterChanged, Fire], events: [Joined]
}).logic({
  init: () => [],
  update: {
    RosterChanged: ($, { changes }) => $.emit(...changes.flatMap(({ previous, current }) =>
      current.present && current.member !== previous.member ? [new Joined({ id: current.member })] : [])),
    Fire: $ => $.set([...$.model, $.player.member])
  }
})
const game = Multiplayer.bind(Multiplayer.define(arena, { maxPlayers: 64, hashInterval: 1 }))

it.effect("reserves all 64 slots atomically, enforces guards and revokes handles on stop", () =>
  Effect.gen(function*() {
    const server = yield* ServerHost.open(game, {}, { match: "round" })
    assert.equal((yield* server.read(s => s.confirmed.players)).every(p => p.member === null), true)
    const denied = yield* Effect.flip(server.claim({ when: s => s.tick > 0 }))
    assert.ok(denied instanceof ServerHost.ClaimRejected && denied.reason === "denied")
    const unknown = yield* Effect.flip(server.claim({ player: "no" }))
    assert.ok(unknown instanceof ServerHost.ClaimRejected && unknown.reason === "unknown")
    const members = yield* Effect.forEach(game.players, () => server.claim(), { concurrency: "unbounded" })
    assert.equal(new Set(members.map(m => m.id)).size, 64)
    assert.equal(new Set(members.map(m => m.slot)).size, 64)
    const occupied = yield* Effect.flip(server.claim({ player: "63" }))
    const full = yield* Effect.flip(server.claim())
    assert.ok(occupied instanceof ServerHost.ClaimRejected && occupied.reason === "occupied")
    assert.ok(full instanceof ServerHost.ClaimRejected && full.reason === "full")
    yield* server.advance
    assert.ok(yield* server.read(s => s.confirmed.players.every(p => !!p.member && !p.present)))
    yield* server.stop
    assert.ok((yield* Effect.flip(server.claim())) instanceof Session.Closed)
    const [peer, link] = yield* Transport.pair()
    assert.ok((yield* Effect.flip(members[0]!.serve(peer))) instanceof Session.Closed)
    assert.equal((yield* Effect.flip(link.receive)).reason, "closed")
  }))

it.effect("reconnects only across confirmed absence, replaces the occupant and replays the match", () =>
  Effect.gen(function*() {
    const server = yield* ServerHost.open(game, {}, { match: "round" })
    const tape = yield* Replay.record(server)
    const scope = yield* Scope.make()
    const member = yield* server.claim({ player: "63" }).pipe(Scope.provide(scope))
    const [wire, link] = yield* Transport.pair()
    const first = yield* Effect.forkScoped(member.serve(wire), { startImmediately: true })
    yield* server.advance
    const client = yield* Multiplayer.client(game, "63", yield* link.receive)
    yield* client.player.send(new Fire())
    const packet = (yield* client.step()).packet
    yield* link.send(packet)
    while (!(yield* server.stats).peers[0]?.received) yield* Effect.yieldNow
    yield* server.advance
    yield* client.receive(yield* link.receive)
    assert.deepEqual(yield* client.read(s => s.confirmed.model), [member.id])
    yield* Fiber.interrupt(first)
    const [next, remote] = yield* Transport.pair()
    const reconnected = yield* Effect.forkScoped(member.serve(next), { startImmediately: true })
    yield* server.advance
    assert.deepEqual(yield* server.read(s => s.confirmed.players[63]), { slot: 63, member: member.id, present: false })
    assert.equal((yield* server.stats).peers.length, 0)
    yield* server.advance
    const resumed = yield* Multiplayer.client(game, "63", yield* remote.receive)
    assert.equal(yield* resumed.read(s => s.confirmed.players[63]!.member), member.id)
    yield* Scope.close(scope, Exit.void)
    yield* Fiber.join(reconnected)
    const replacement = yield* server.claim({ player: "63", when: s => s.tick === 4 })
    assert.notEqual(replacement.id, member.id)
    const [newPeer, fresh] = yield* Transport.pair()
    yield* Effect.forkScoped(replacement.serve(newPeer), { startImmediately: true })
    yield* server.advance
    const joined = yield* Multiplayer.client(game, "63", yield* fresh.receive)
    assert.equal(yield* joined.read(s => s.confirmed.players[63]!.member), replacement.id)
    yield* fresh.send(packet)
    while (!(yield* server.stats).peers[0]?.received) yield* Effect.yieldNow
    yield* server.advance
    const recording = yield* Replay.decode(Replay.encode(yield* tape.stop))
    assert.deepEqual(recording.ticks[4]!.frames[0]!.events, [{ _tag: "Joined", id: replacement.id }])
    const replay = yield* Replay.verify(arena, recording)
    assert.deepEqual(replay.state.model, [member.id])
    assert.equal(replay.checkpoint, yield* server.checkpoint)
  }))
