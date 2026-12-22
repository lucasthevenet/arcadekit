/**
 * The chat panel and the party on the old runtime: a recorded or profiled session of `ServerHost`, `ClientHost` and
 * `Multiplayer`, and the control that a recorded UI session of `Session.open` does capture a private command. The
 * kernel has no recording of a local scene, so these go in phase 6 with the hosts they test.
 */
import assert from "node:assert/strict"
import { once } from "node:events"
import { WebSocketServer, type WebSocket } from "ws"
import { it } from "@effect/vitest"
import { Effect, Fiber, Schema, Stream } from "effect"
import { NetAddress } from "effect/net"
import { Message, Scene, Session } from "arcadekit"
import { ClientHost } from "arcadekit/client"
import { Profiler } from "arcadekit/inspector"
import { Multiplayer } from "arcadekit/multiplayer"
import { Replay } from "arcadekit/replay"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Dash, Race } from "./legacy-track.ts"
import { party } from "../examples/social/party.ts"
import { makePanel, SubmitChat } from "./legacy-social.ts"
import { connect, serve } from "../examples/social/socket.ts"

const websocket = Effect.gen(function*() {
  const server = yield* Effect.acquireRelease(
    Effect.sync(() => new WebSocketServer({ host: "127.0.0.1", port: 0, perMessageDeflate: false })),
    server => Effect.sync(() => {
      for (const peer of server.clients) peer.terminate()
      server.close()
    })
  )
  yield* Effect.promise(() => once(server, "listening"))
  const address = server.address()
  if (typeof address === "string" || !address) throw new Error("No TCP port")
  const accepted = once(server, "connection")
  const a = yield* Transport.connect("ws://127.0.0.1:" + address.port)
  const [socket] = yield* Effect.promise(() => accepted)
  const b = yield* Transport.webSocket(socket as WebSocket)
  const [client, host] = yield* Effect.all([
    Transport.multiplex(a, ["game", "social"]), Transport.multiplex(b, ["game", "social"])
  ], { concurrency: 2 })
  return { client, host, address: NetAddress.inetAddressFromIpStringUnsafe(address.address, address.port) }
})

it.live("delivers a private invite before a rollback snapshot and keeps RPC alive across matches", () =>
  Effect.gen(function*() {
    const { client, host, address } = yield* websocket
    let active = true, muted = false
    const join = party()
    const member = yield* join({ author: "Ada", active: () => active, muted: () => muted })
    const server = yield* Effect.forkScoped(serve(host.social, address).pipe(Effect.provide(member.handlers)))
    const social = yield* connect(client.social)
    const marker = "only-in-party-707"
    member.invite(marker, "Grace")
    const invitation = yield* social.Inbox().pipe(Stream.take(1), Stream.runCollect)
    assert.deepEqual(invitation, [{ _tag: "PartyInvite", partyId: marker, invitedBy: "Grace" }])

    const play = (name: string, local: Transport.Connection, remote: Transport.Connection) => Effect.scoped(
      Effect.gen(function*() {
        const authority = yield* ServerHost.start(Race, {}, { match: name, seed: 42 })
        const recording = yield* Replay.record(authority)
        const profile = yield* Profiler.attach(authority)
        const seat = yield* authority.claim({ player: "coral" })
        yield* Effect.forkScoped(seat.serve(remote), { startImmediately: true })
        const player = yield* ClientHost.join(Race.definition, {
          player: "coral", players: Race.players, match: name, connect: Effect.succeed(local)
        })
        const ticket = yield* player.player.send(new Dash())
        const { id } = yield* social.PostChat({ text: marker })
        const messages = yield* social.Inbox().pipe(Stream.take(1), Stream.runCollect)
        assert.deepEqual(messages, [{ _tag: "ChatLine", author: "Ada", text: marker, id }])
        yield* ticket.awaitConfirmed
        const tape = yield* recording.stop
        assert.ok(!Replay.encode(tape).includes(marker))
        assert.ok(!(yield* authority.checkpoint).includes(marker))
        assert.ok(!JSON.stringify(yield* authority.stats).includes(marker))
        assert.ok(!JSON.stringify(yield* profile.snapshot).includes(marker))
        yield* Replay.verify(Race.scene, tape)
      })
    )
    yield* play("one", client.game, host.game)
    muted = true
    assert.equal(yield* Effect.flip(social.PostChat({ text: marker })), "Muted")
    muted = false
    const [a, b] = yield* Transport.pair()
    yield* play("two", a, b)
    // Positive control only. A recorded UI session would capture a private command.
    const panel = yield* Session.open(makePanel(social), {})
    const captured = yield* Replay.record(panel)
    yield* panel.send(new SubmitChat({ text: marker }))
    yield* panel.step()
    assert.ok(Replay.encode(yield* captured.stop).includes(marker))
    active = false
    assert.equal(yield* Effect.flip(social.PostChat({ text: marker })), "Unavailable")
    yield* client.social.close
    yield* Fiber.join(server)
  }), 15000)

it.effect("confirms 64 player tickets alongside a party broadcast and replays gameplay alone", () =>
  Effect.gen(function*() {
    class Ready extends Message.player("Ready") {}
    const logic = Scene.define({ name: "Ready", messages: [Ready], model: Schema.Int }).logic({
      init: () => 0, update: { Ready: $ => $.model + 1 }
    })
    const game = Multiplayer.bind(Multiplayer.define(logic, { maxPlayers: 64, hashInterval: 1 }))
    const host = yield* Multiplayer.host(game, {}, { match: "large", seed: 12 })
    const recording = yield* Replay.record(host)
    const marker = "private-party-64"
    const clients = yield* Effect.forEach(game.players, player => Effect.gen(function*() {
      const [a, b] = yield* Transport.pair()
      const [remote, local] = yield* Effect.all([
        Transport.multiplex(a, ["game", "social"]), Transport.multiplex(b, ["game", "social"])
      ], { concurrency: 2 })
      yield* remote.game.send(yield* host.snapshot(player))
      const client = yield* Multiplayer.client(game, player, yield* local.game.receive)
      const ticket = yield* client.player.send(new Ready())
      yield* local.game.send((yield* client.step()).packet)
      yield* remote.social.send(marker)
      return { player, client, ticket, remote, local }
    }), { concurrency: 8 })
    for (const { player, remote } of clients) yield* host.receive(player, yield* remote.game.receive)
    yield* host.step()
    const frame = yield* host.confirm()
    const expected = yield* host.checkpoint
    assert.equal(yield* host.read(s => s.confirmed.model), 64)
    for (const { player, client, ticket, remote, local } of clients) {
      yield* remote.game.send(frame)
      yield* client.receive(yield* local.game.receive)
      assert.equal((yield* ticket.awaitConfirmed).player.slot, Number(player))
      assert.equal(yield* client.checkpoint, expected)
      assert.equal(yield* local.social.receive, marker)
    }
    const tape = yield* recording.stop
    assert.ok(!Replay.encode(tape).includes(marker))
    assert.equal((yield* Replay.verify(logic, tape)).checkpoint, expected)
  }), 15000)

