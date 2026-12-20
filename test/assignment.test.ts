import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Deferred, Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"
import { Session } from "arcadekit"
import { ClientHost } from "arcadekit/client"
import { Multiplayer } from "arcadekit/multiplayer"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Race, Dash } from "../examples/multiplayer/multiplayer.ts"

const online = Race.definition

it.effect("one definition serves independent matches with frozen runtime seat orders", () =>
  Effect.gen(function*() {
    const signature = online.signature
    const roster = ["cat", "dog"]
    const a = yield* ServerHost.start(online, {}, { match: "a", players: roster })
    const b = yield* ServerHost.open(online, {}, { match: "b", players: ["bee", "bat"] as string[] })
    roster.reverse()
    assert.deepEqual(a.players, ["cat", "dog"])
    assert.ok(Object.isFrozen(a.players))
    assert.equal(online.signature, signature)
    assert.ok(!("players" in online))
    assert.notEqual(Multiplayer.bind(online, a.players).signature, Multiplayer.bind(online, b.players).signature)
    for (const players of [[], [""], ["cat", "cat"], ["x", "y", "z"]]) {
      const error = yield* Effect.flip(ServerHost.open(online, {}, { match: "bad", players }))
      assert.ok(error instanceof Multiplayer.InvalidPacket)
    }
    for (const server of [a, b]) {
      const [client, remote] = yield* Transport.pair()
      const player = server.players[1]!
      yield* Effect.forkScoped((yield* server.claim({ player })).serve(remote), { startImmediately: true })
      if (server === b) yield* b.advance
      else yield* TestClock.adjust(20)
      const session = yield* ClientHost.join(online, {
        match: server.match, players: server.players, player, connect: Effect.succeed(client)
      })
      assert.equal(session.player.slot, 1)
      assert.equal(session.player.id, player)
      assert.deepEqual(session.players, server.players)
      const pending = yield* session.player.send(new Dash())
      yield* TestClock.adjust(200)
      assert.equal(yield* session.read(s => s.tick), yield* session.prediction.read(s => s.confirmed.tick))
      if (server === b) {
        assert.equal(yield* session.read(s => s.tick), 1)
        assert.ok((yield* session.prediction.read(s => s.predicted.tick)) > 0)
      } else assert.equal((yield* pending.awaitConfirmed).player.slot, 1)
      yield* session.stop
      if (server === b) assert.ok((yield* Effect.flip(pending.awaitConfirmed)) instanceof Session.Closed)
    }
  }))

it.effect("a failed handshake releases connection and acquisition resources before returning", () =>
  Effect.gen(function*() {
    const host = yield* Multiplayer.host(Race, {}, { match: "one" })
    const snapshot = yield* host.snapshot("coral")
    const valid = { match: "one", players: Race.players, player: "coral" } as const
    for (const [expected, first, limit] of [
      [valid, "{", 12], [valid, snapshot, 3], [{ ...valid, match: "two" }, snapshot, 12],
      [{ ...valid, player: "mint" }, snapshot, 12],
      [{ ...valid, players: ["mint", "coral"] }, snapshot, 12],
      [valid, JSON.stringify({ ...JSON.parse(snapshot), version: 3 }), 12]
    ] as const) {
      let links = 0, resources = 0
      const connect = Effect.gen(function*() {
        yield* Effect.addFinalizer(() => Effect.sync(() => { resources++ }))
        return { receive: Effect.succeed(first), send: () => Effect.void, close: Effect.sync(() => { links++ }) }
      })
      const failure = yield* Effect.flip(ClientHost.join(online, { ...expected, connect }, { maxPrediction: limit }))
      assert.ok(failure instanceof Multiplayer.InvalidPacket)
      assert.deepEqual([links, resources], [1, 1])
    }
  }))

it.effect("cancellation during connect or first receive releases only acquired resources", () =>
  Effect.gen(function*() {
    for (const blockConnect of [true, false]) {
      const ready = yield* Deferred.make<void>()
      let links = 0, resources = 0
      const block = Effect.andThen(Deferred.succeed(ready, undefined), Effect.never)
      const connect = Effect.gen(function*() {
        yield* Effect.addFinalizer(() => Effect.sync(() => { resources++ }))
        if (blockConnect) return yield* block
        return { receive: block, send: () => Effect.void, close: Effect.sync(() => { links++ }) }
      })
      const fiber = yield* Effect.forkChild(ClientHost.join(online, {
        match: "one", players: Race.players, player: "mint", connect
      }))
      yield* Deferred.await(ready)
      yield* Fiber.interrupt(fiber)
      assert.deepEqual([links, resources], [blockConnect ? 0 : 1, 1])
    }
  }))

it.effect("a sampler failure closes the joined session and releases the link exactly once", () =>
  Effect.gen(function*() {
    const host = yield* Multiplayer.host(Race, {}, { match: "one" })
    const [client, remote] = yield* Transport.pair()
    yield* remote.send(yield* host.snapshot("coral"))
    let releases = 0
    const connect = Effect.acquireRelease(Effect.succeed(client), () => Effect.sync(() => { releases++ }))
    const live = yield* ClientHost.join(online, {
      match: "one", players: Race.players, player: "coral", connect
    }, { input: Effect.fail("unplugged") })
    const ticket = yield* live.player.send(new Dash())
    yield* TestClock.adjust(100)
    assert.equal(yield* Effect.flip(live.awaitExit), "unplugged")
    assert.ok((yield* Effect.flip(ticket.awaitConfirmed)) instanceof Session.Closed)
    yield* live.stop
    assert.equal(releases, 1)
  }))

it.effect("a closed input device is a sampler failure even while the session is open", () =>
  Effect.gen(function*() {
    const host = yield* Multiplayer.host(Race, {}, { match: "one" })
    const [client, remote] = yield* Transport.pair()
    yield* remote.send(yield* host.snapshot("coral"))
    const closed = new Session.Closed()
    const live = yield* ClientHost.join(online, {
      match: "one", players: Race.players, player: "coral", connect: Effect.succeed(client)
    }, { input: Effect.fail(closed) })
    const exit = yield* Effect.forkChild(Effect.flip(live.awaitExit), { startImmediately: true })
    yield* TestClock.adjust(100)
    assert.ok(exit.pollUnsafe())
    assert.equal(yield* Fiber.join(exit), closed)
  }))
