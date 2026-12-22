import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Deferred, Effect, Fiber, Latch } from "effect"
import { TestClock } from "effect/testing"
import { Actions, Session, Policy, Scene } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Replay } from "arcadekit/replay"
import { ServerHost, SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Dash, Dashed, Race, Track } from "../examples/multiplayer/multiplayer.ts"
import { RaceLogic, TapBoost } from "../examples/harbor/index.ts"

const options = { match: "cup", seed: 99 }
const join = (server: ServerHost.Manual<typeof Track.spec, "mint" | "coral", unknown>, player: "mint" | "coral") =>
  Effect.gen(function*() {
    const [link, remote] = yield* Transport.pair()
    const member = yield* server.claim({ player })
    const task = yield* Effect.forkScoped(member.serve(remote), { startImmediately: true })
    while (!(yield* server.read(s => s.confirmed.players[member.slot]!.present))) yield* server.advance
    const client = yield* Multiplayer.client(Race, player, yield* link.receive)
    const send = (input?: { readonly move?: number }, commands: readonly Dash[] = []) => Effect.gen(function*() {
      for (const command of commands) yield* client.player.send(command)
      const { packet } = yield* client.step(input)
      yield* link.send(packet)
    })
    return { member, task, client, link, send, read: Effect.flatMap(link.receive, client.receive) }
  })

function received(stats: Effect.Effect<ServerHost.Stats<string>>, count: number) {
  return Effect.gen(function*() {
    while ((yield* stats).peers.reduce((n, p) => n + p.received, 0) < count) yield* Effect.yieldNow
  })
}

it.live("the host snapshots joins, corrects late inputs and broadcasts contiguous final frames with replay parity", () =>
  Effect.gen(function*() {
    const server = yield* ServerHost.open(Race, {}, { ...options, confirmationDelay: 2 })
    const a = yield* join(server, "coral")
    const recorder = yield* Replay.record(server)
    const copy = yield* Replay.record(a.client)
    yield* a.send({ move: 1 }, [new Dash()])
    yield* received(server.stats, 1)
    assert.equal(yield* server.read(s => s.rollbacks), 1)
    assert.equal(yield* server.read(s => s.confirmed.tick), 1)
    yield* server.advance
    assert.equal((yield* a.read).confirmed, 2)
    const b = yield* join(server, "mint")
    assert.equal(yield* b.client.checkpoint, yield* server.checkpoint)
    for (let i = 3; i <= 5; i++) assert.equal((yield* a.read).confirmed, i)
    yield* b.send({}, [new Dash()])
    yield* received(server.stats, 2)
    for (let i = 6; i <= 35; i++) {
      yield* server.advance
      assert.equal((yield* a.read).confirmed, i)
      assert.equal((yield* b.read).confirmed, i)
    }
    assert.equal(yield* a.client.checkpoint, yield* server.checkpoint)
    assert.equal(yield* b.client.checkpoint, yield* server.checkpoint)
    assert.equal(Replay.diff(yield* recorder.stop, yield* copy.stop), undefined)
    yield* server.stop
    yield* Fiber.join(a.task)
    yield* Fiber.join(b.task)
    assert.equal((yield* server.stats).peers.length, 0)
    assert.equal((yield* Effect.flip(server.advance))._tag, "Closed")
    assert.equal((yield* Effect.flip(a.link.receive)).reason, "closed")
  }), 5000)

it.effect("the automatic host follows the scene clock and stops without another tick", () =>
  Effect.gen(function*() {
    const server = yield* ServerHost.start(Race, {}, { ...options, confirmationDelay: 1 })
    yield* TestClock.adjust(500)
    assert.equal(yield* server.read(s => s.predicted.tick), 30)
    assert.equal(yield* server.read(s => s.confirmed.tick), 29)
    yield* server.stop
    yield* server.awaitExit
    const end = yield* server.checkpoint
    yield* TestClock.adjust(500)
    assert.equal(yield* server.checkpoint, end)
  }), 5000)

it.live("a blocked writer only exhausts its own queue and is interrupted at the limit", () =>
  Effect.gen(function*() {
    const server = yield* ServerHost.open(Race, {}, { ...options, sendCapacity: 2 })
    const a = yield* join(server, "coral")
    const waiting = Latch.makeUnsafe()
    let closed = 0, writing = false
    const slow = yield* Effect.forkScoped((yield* server.claim({ player: "mint" })).serve({
      receive: Effect.never,
      send: () => Effect.gen(function*() {
        writing = true
        yield* waiting.open
        yield* Effect.never
      }).pipe(Effect.ensuring(Effect.sync(() => { writing = false }))),
      close: Effect.sync(() => { closed++ })
    }), { startImmediately: true })
    yield* server.advance
    assert.equal((yield* a.read).confirmed, 2)
    yield* waiting.await
    for (let i = 3; i <= 5; i++) {
      yield* server.advance
      assert.equal((yield* a.read).confirmed, i)
    }
    const error = yield* Effect.flip(Fiber.join(slow))
    assert.ok(error instanceof Transport.Failure)
    assert.equal(error.reason, "backpressure")
    assert.equal(error.direction, "outbound")
    assert.equal(writing, false)
    assert.equal(closed, 1)
    assert.equal((yield* server.stats).overflows, 1)
    yield* server.advance
    assert.equal((yield* a.read).confirmed, 6)
  }), 5000)

it.live("duplicate assignments and spoofed input are rejected without touching the other player", () =>
  Effect.gen(function*() {
    const server = yield* ServerHost.open(Race, {}, options)
    const a = yield* join(server, "coral")
    const [extra, other] = yield* Transport.pair()
    const duplicate = yield* Effect.flip(a.member.serve(extra))
    assert.ok(duplicate instanceof ServerHost.PlayerUnavailable)
    assert.equal(duplicate.reason, "connected")
    assert.equal((yield* Effect.flip(other.receive)).reason, "closed")
    const b = yield* join(server, "mint")
    yield* a.client.player.send(new Dash())
    const forged = yield* a.client.step()
    yield* b.link.send(forged.packet)
    assert.equal((yield* Effect.flip(Fiber.join(b.task)))._tag, "InvalidPacket")
    yield* server.advance
    yield* a.read
    assert.equal(yield* a.client.read(s => s.confirmed.model.coral), 0)
    assert.deepEqual((yield* server.stats).peers.map(p => p.player), ["coral"])
  }), 5000)

it.live("input budgets count duplicates, reset per tick and bound work from one sender", () =>
  Effect.gen(function*() {
    const server = yield* ServerHost.open(Race, {}, { ...options, inputBudget: 1 })
    const a = yield* join(server, "mint")
    yield* a.send({})
    yield* received(server.stats, 1)
    yield* server.advance
    const second = yield* a.client.step({ move: 1 })
    yield* a.link.send(second.packet)
    yield* a.link.send(second.packet)
    const failure = yield* Effect.flip(Fiber.join(a.task))
    assert.ok(failure instanceof Transport.Failure)
    assert.equal(failure.direction, "inbound")
    assert.equal((yield* server.stats).overflows, 1)
    yield* server.advance
    // The connection closed before the next tick, so its future movement is discarded.
    assert.equal(yield* server.read(s => s.confirmed.model.mint), 0)
  }), 5000)

it.live("policy backpressure retries exactly the pending confirmation", () =>
  Effect.gen(function*() {
    const entered = Latch.makeUnsafe(), resume = Latch.makeUnsafe(), done = Latch.makeUnsafe()
    const policy = Policy.on(Track, Dashed).make(({ tick }) => tick === 2
      ? Effect.andThen(entered.open, resume.await)
      : done.open)
    const rules = Multiplayer.bind(Multiplayer.define(Race.scene.pipe(Scene.withPolicy(policy)), Race.definition), Race.players)
    const server = yield* ServerHost.open(rules, {}, { ...options, policyCapacity: 1 })
    const a = yield* join(server, "coral")
    yield* a.send({}, [new Dash()])
    yield* received(server.stats, 1)
    yield* server.advance
    yield* entered.await
    const b = yield* join(server, "mint")
    yield* b.send({}, [new Dash()])
    yield* received(server.stats, 2)
    yield* server.advance
    for (let i = 0; i < 2; i++) assert.ok((yield* Effect.flip(server.advance)) instanceof Session.PolicyBusy)
    assert.equal(yield* server.read(s => s.predicted.tick), 5)
    assert.equal(yield* server.read(s => s.confirmed.tick), 4)
    yield* resume.open
    yield* done.await
    yield* server.advance
    assert.equal(yield* server.read(s => s.predicted.tick), 5)
    assert.equal((yield* server.stats).policyStalls, 2)
    for (let i = 2; i <= 5; i++) assert.equal((yield* a.read).confirmed, i)
    assert.equal(yield* a.client.checkpoint, yield* server.checkpoint)
  }), 5000)

it.live("a failed host policy terminates connections and preserves the typed exit", () =>
  Effect.gen(function*() {
    const policy = Policy.on(Track, Dashed).make(() => Effect.fail("unavailable"))
    const rules = Multiplayer.bind(Multiplayer.define(Race.scene.pipe(Scene.withPolicy(policy)), Race.definition), Race.players)
    const server = yield* ServerHost.open(rules, {}, options)
    const a = yield* join(server, "coral")
    yield* a.send({}, [new Dash()])
    yield* received(server.stats, 1)
    yield* server.advance
    assert.equal(yield* Effect.flip(server.awaitExit), "unavailable")
    assert.equal((yield* server.stats).peers.length, 0)
    assert.equal((yield* Effect.flip(a.link.receive)).reason, "closed")
  }), 5000)

it.live("closing the host scope retires connections running in independent scopes", () =>
  Effect.gen(function*() {
    const [link, remote] = yield* Transport.pair()
    const ready = yield* Deferred.make<ServerHost.Member<"mint" | "coral">>()
    const task = yield* Effect.forkScoped(Effect.flatMap(Deferred.await(ready), h => h.serve(remote)))
    yield* Effect.scoped(Effect.gen(function*() {
      const server = yield* ServerHost.open(Race, {}, options)
      yield* Deferred.succeed(ready, yield* server.claim({ player: "mint" }))
      yield* Effect.yieldNow
      yield* server.advance
      yield* link.receive
    }))
    yield* Fiber.join(task)
    assert.equal((yield* Effect.flip(link.receive)).reason, "closed")
  }), 5000)

// Kernel sessions, phase 3 of design/rendering-api/PLAN.md. Wire version 8, served beside the version 7 host above.

/** One tick on each side: the client submits, the host confirms it, and the client reads the commit back. */
const race = <E, R>(client: SessionHost.Client<E, R>, server: SessionHost.Host<E, R>, ticks: number) =>
  Effect.gen(function*() {
    for (let at = 0; at < ticks; at++) {
      const before = server.session.confirmed.tick
      yield* client.tick()
      // The host confirms as soon as the frame arrives, which takes a turn of the transport.
      for (let tries = 0; tries < 100 && server.session.confirmed.tick === before; tries++) {
        yield* Effect.sleep("1 millis")
        yield* server.advance()
      }
      // A client holds a bounded prediction, so it takes each commit as it lands instead of running away.
      yield* client.settle
    }
    for (let tries = 0; tries < 100 && client.session.confirmed.tick < server.session.confirmed.tick; tries++) {
      yield* Effect.sleep("1 millis")
      yield* client.settle
    }
  })

it.live("serves a kernel session and joins a client that converges on the authority's commits", () =>
  Effect.gen(function*() {
    const plan = Session.online(RaceLogic, { room: "harbor", seats: 1, props: { laps: 1 } })
    const server = yield* SessionHost.host(plan, { match: "harbor", signature: "harbor/1", checkpointInterval: 5 })
    const [link, remote] = yield* Transport.pair()
    yield* server.serve("0", remote)
    const client = yield* SessionHost.join(RaceLogic, link, {
      match: "harbor", signature: "harbor/1", player: "0"
    })
    assert.equal(client.session.confirmed.tick, 0)
    assert.equal(client.session.program.name, "Race")

    yield* race(client, server, 20)
    assert.equal(server.session.confirmed.tick, 20)
    assert.equal(client.session.confirmed.tick, 20)
    assert.deepEqual(client.session.confirmed, server.session.confirmed)
    assert.equal(server.peers.length, 1)
    assert.ok(server.peers[0]!.received >= 20)

    // A message queued on the client's session leaves with its next frame.
    client.session.send("0", "Boat", new TapBoost(), "0")
    yield* race(client, server, 5)
    const sent = server.session.line.confirmedInputs.flatMap(input => input.frames["0"]?.messages ?? [])
    assert.equal(sent.length, 1)
    assert.deepEqual(client.session.confirmed, server.session.confirmed)
  }))

it.live("a spectator receives commits and submits nothing", () =>
  Effect.gen(function*() {
    const plan = Session.online(RaceLogic, { room: "harbor", seats: 1, props: { laps: 1 } })
    const server = yield* SessionHost.host(plan, { match: "harbor", signature: "harbor/1" })
    const [link, remote] = yield* Transport.pair()
    yield* server.serve(null, remote)
    const watcher = yield* SessionHost.join(RaceLogic, link, {
      match: "harbor", signature: "harbor/1", player: null
    })
    // The authority plays the only seat itself, so nothing waits on the spectator.
    for (let at = 0; at < 5; at++) yield* server.advance({ "0": Actions.neutral })
    for (let tries = 0; tries < 100 && watcher.session.confirmed.tick < 5; tries++) {
      yield* Effect.sleep("1 millis")
      yield* watcher.settle
    }
    assert.equal(watcher.session.confirmed.tick, 5)
    assert.deepEqual(watcher.session.confirmed, server.session.confirmed)
    assert.equal(server.peers[0]!.received, 0)
  }))
