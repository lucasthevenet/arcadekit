import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Cause, Effect, Exit, Fiber, Schema } from "effect"
import { Input, Node, Player, Session } from "arcadekit"
import { Replica } from "arcadekit/replication"
import { SessionHost } from "arcadekit/server"
import { TestNetwork } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"

it.effect("link time is independent of wall time, with asymmetric delays and stable ordering", () =>
  Effect.gen(function*() {
    const link = yield* TestNetwork.pair({ latency: 2, upstream: { latency: 4 } })
    yield* link.client.send("one")
    yield* link.client.send("two")
    yield* link.server.send("reply")
    assert.equal(link.upstream.inFlight, 2)
    assert.equal(link.advance(), 0)
    assert.deepEqual(yield* link.client.drain, [])
    assert.equal(link.advance(), 1)
    assert.equal(yield* link.client.receive, "reply")
    assert.equal(link.downstream.pendingBytes, 0)
    assert.equal(link.advance(2), 2)
    assert.equal(link.tick, 4)
    assert.equal(link.upstream.queued, 2)
    assert.deepEqual(yield* link.server.drain, ["one", "two"])
    assert.equal(link.upstream.queued, 0)
    assert.equal(link.upstream.pendingBytes, 0)
    assert.throws(() => link.advance(-1), RangeError)
  }), 4000)

it.effect("fault schedules are repeatable, independent in each direction and ordered by default", () => Effect.gen(function*() {
  const sample = (reorder: boolean, reverse = false) => Effect.scoped(Effect.gen(function*() {
    const link = yield* TestNetwork.pair({ latency: 4, jitter: 4, reorder, loss: 0.2, duplicate: 0.4, seed: 783 })
    const trace = []
    for (let i = 0; i < 35; i++) {
      yield* link.client.send(String(i))
      if (reverse) yield* link.server.send("ack")
      link.advance()
      trace.push(yield* link.server.drain)
    }
    link.advance(8)
    trace.push(yield* link.server.drain)
    const stats = link.upstream
    assert.ok(stats.duplicated > 0 && stats.lost > 0)
    assert.equal(stats.sent - stats.lost + stats.duplicated, stats.delivered)
    assert.equal(stats.delivered, trace.flat().length)
    assert.equal(stats.inFlight + stats.queued, 0)
    return trace
  }))
  const first = yield* sample(true)
  assert.deepEqual(first, yield* sample(true, true))
  const sorted = first.flat().map(Number).sort((a, b) => a - b)
  assert.notDeepEqual(first.flat().map(Number), sorted)
  assert.deepEqual((yield* sample(false)).flat().map(Number), sorted)
}))

it.effect("partition discards traffic in flight, preserves delivered packets and permits recovery", () =>
  Effect.gen(function*() {
    const link = yield* TestNetwork.pair({ latency: 1 })
    yield* link.client.send("early")
    link.advance()
    yield* link.client.send("in flight")
    link.partition(true)
    yield* link.server.send("offline")
    assert.equal(link.partitioned, true)
    assert.equal(link.advance(12), 0)
    assert.equal(link.upstream.pendingBytes, 5)
    assert.deepEqual(yield* link.server.drain, ["early"])
    assert.equal(link.downstream.lost, 1)
    assert.equal(link.upstream.lost, 1)
    link.partition(false)
    yield* link.server.send("back")
    link.advance()
    assert.equal(yield* link.client.receive, "back")
  }), 4000)

it.effect("reshaping a live link changes new traffic only and keeps ordered delivery", () =>
  Effect.gen(function*() {
    const link = yield* TestNetwork.pair({ latency: 5 })
    yield* link.client.send("slow")
    link.shape({ latency: 1, downstream: { latency: 3, loss: 1 } })
    yield* link.client.send("fast")
    yield* link.server.send("lost")
    link.advance(4)
    assert.deepEqual(yield* link.server.drain, [])
    link.advance()
    assert.deepEqual(yield* link.server.drain, ["slow", "fast"])
    assert.equal(link.downstream.lost, 1)
    link.shape({ latency: 2 })
    yield* link.client.send("late")
    link.shape({ latency: 1, reorder: true })
    yield* link.client.send("early")
    link.advance()
    assert.deepEqual(yield* link.server.drain, ["early"])
    link.advance()
    assert.deepEqual(yield* link.server.drain, ["late"])
    assert.throws(() => link.shape({ latency: 3, upstream: { loss: 2 } }), RangeError)
    yield* link.server.send("kept")
    link.advance()
    assert.deepEqual(yield* link.client.drain, ["kept"])
  }), 4000)

it.effect("limits include UTF-8 and duplicate packets, and overflow closes both ends atomically", () =>
  Effect.gen(function*() {
    for (const options of [{ maxQueuedBytes: 5 }, { capacity: 1 }, { duplicate: 1, capacity: 1 }, { maxPacketBytes: 2 }]) {
      const link = yield* TestNetwork.pair({ latency: 2, ...options })
      if (!options.maxPacketBytes && !options.duplicate) yield* link.client.send("abc")
      const error = yield* Effect.flip(link.client.send("☀"))
      assert.ok(error instanceof Transport.Failure)
      assert.equal(error.reason, options.maxPacketBytes ? "oversized" : "backpressure")
      assert.equal(error.direction, "outbound")
      assert.equal(link.closed, true)
      assert.equal(link.upstream.inFlight + link.upstream.pendingBytes, 0)
      assert.equal((yield* Effect.flip(link.server.receive)).direction, "inbound")
      assert.equal((yield* Effect.flip(link.client.drain)).direction, "outbound")
      assert.strictEqual(yield* Effect.flip(link.client.send("retry")), error)
    }
  }), 4000)

it.effect("scope exit drops pending packets, wakes readers and prevents writes", () =>
  Effect.gen(function*() {
    const link = yield* Effect.scoped(Effect.gen(function*() {
      const link = yield* TestNetwork.pair({ latency: 2 })
      yield* link.client.send("pending")
      return link
    }))
    assert.equal(link.closed, true)
    assert.equal(link.advance(12), 0)
    assert.equal((yield* Effect.flip(link.server.receive)).reason, "closed")
    assert.equal((yield* Effect.flip(link.server.send("late"))).reason, "closed")
    const other = yield* TestNetwork.pair()
    const reader = yield* Effect.forkScoped(other.client.receive, { startImmediately: true })
    yield* other.server.close
    yield* other.client.close
    assert.equal((yield* Effect.flip(Fiber.join(reader))).reason, "closed")
  }), 4000)

it.effect("what one end sent before it closed is still on its way to the other", () => Effect.gen(function*() {
  const link = yield* TestNetwork.pair({ latency: 3 })
  yield* link.server.send("first")
  link.advance(1)
  yield* link.server.send("last words")
  yield* link.server.close
  assert.ok(link.closed)
  assert.equal((yield* Effect.flip(link.server.send("more"))).reason, "closed")
  link.advance(2)
  assert.deepEqual(yield* link.client.drain, ["first"])
  // This end does not know yet, so what it sends goes nowhere.
  yield* link.client.send("hello?")
  link.advance(1)
  assert.equal(yield* link.client.receive, "last words")
  assert.equal((yield* Effect.flip(link.client.receive)).reason, "closed")
  assert.equal((yield* Effect.flip(link.client.drain)).reason, "closed")
  assert.equal((yield* Effect.flip(link.client.send("hello?"))).reason, "closed")
  assert.deepEqual([link.downstream.queued, link.downstream.pendingBytes, link.upstream.sent], [0, 0, 0])
}))

it.effect("bad network settings are rejected before endpoints are exposed", () => Effect.gen(function*() {
  for (const invalid of [{ loss: -0.1 }, { duplicate: 1.1 }, { jitter: NaN }, { seed: -1 },
    { latency: 0.5 }, { upstream: { loss: Infinity } }, { capacity: 0 }]) {
    const exit = yield* Effect.exit(TestNetwork.pair(invalid))
    assert.ok(Exit.isFailure(exit))
    assert.ok(Cause.squash(exit.cause) instanceof RangeError)
  }
}))

const room = "reef", signature = "reef/1"
const Dive = Input.actions("Dive", { X: Input.axis([Input.keys("KeyA", "KeyD")]) })

class Pilot extends Node.Service<Pilot>()("Pilot", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    const x = yield* Node.state(0)
    yield* Node.process(Effect.flatMap(Node.input(Dive, player), ({ X }) => x.update(x => x + X * 6)))
    return { player, x: x.get }
  })
}) {}
class Reef extends Node.Service<Reef>()("Reef", {
  make: Effect.fnUntraced(function*() {
    const pilots = yield* Node.group("Pilots", Pilot)
    yield* Node.connect(Node.joined, player => pilots.spawn({ player }))
    return { chart: Effect.flatMap(pilots.all, Effect.forEach(({ player, x }) => Effect.map(x, x => ({ player, x })))) }
  })
}) {}
const Game = Node.simulation(Reef, { input: [Dive] })

/** Where every pilot is, which is the part of a snapshot the test follows. */
const Chart = Replica.define({ name: "Chart", version: 1, entity: Schema.Struct({ x: Schema.Finite }), shared: Schema.Int })
const survey = Chart.project(Game, {
  shared: ({ tick }) => tick, entities: commit => commit.read(reef => reef.chart),
  id: ({ player }) => player, interest: () => () => true, entity: ({ x }) => ({ x })
})
const pilots = Session.online(Game, { room, seats: 1 })
const pushing = (x: number): Input.Frame => ({ ...Input.neutral, actions: { [Dive.X.id]: x } })

it.effect("a server, a replica and player input use the link through the public transport contract", () =>
  Effect.gen(function*() {
    const link = yield* TestNetwork.pair({ latency: 2 })
    const host = yield* SessionHost.host(pilots, { match: room, signature, replication: survey })
    yield* Effect.forkScoped(host.serve(Player.Id.make("0"), link.server), { startImmediately: true })
    const receiver = Replica.receiver(Chart, { player: "0", match: room, signature })
    const wire = SessionHost.sessionProtocol({ game: "Reef", signature })
    const read = Effect.gen(function*() {
      for (const packet of yield* link.client.drain) yield* link.client.send(receiver.receive(packet).reply)
      return receiver.latest
    })
    // The first confirmed tick sends the opening chart. A member cannot speak before it, so no frame is waited for.
    yield* host.advance()
    while (!link.downstream.inFlight) yield* Effect.yieldNow
    link.advance(2)
    const opening = (yield* read)!
    const at = opening.entities.find(row => row.id === "0")!.value.x
    for (let tick = 1; tick <= 12; tick++) {
      yield* link.client.send(wire.input(room, opening.tick + tick, { "0": pushing(1) }))
      link.advance()
      yield* Effect.yieldNow
      yield* host.advance()
      yield* Effect.yieldNow
      yield* read
    }
    link.advance(2)
    const view = (yield* read)!
    assert.ok(view.tick > opening.tick)
    assert.ok(view.entities.find(row => row.id === "0")!.value.x > at)
    assert.ok(host.peers[0]!.received > 0)
  }), 4000)

it.effect("replica views converge despite loss, jitter, duplication and a temporary outage", () =>
  Effect.gen(function*() {
    const link = yield* TestNetwork.pair({ seed: 3, latency: 3, jitter: 3, loss: 0.2, duplicate: 0.25, reorder: true })
    const session = yield* Session.run(Session.local(Game, { seats: 1 }))
    const publisher = survey.bind(signature).open(room, Player.Id.make("0"))
    const receiver = Replica.receiver(Chart, { player: "0", match: room, signature, history: 2 })
    const truth = [session.confirmed]
    let stale = 0, resync = 0
    for (let tick = 1; tick <= 600; tick++) {
      if (tick === 120 || tick === 160) link.partition(tick === 120)
      link.advance()
      for (const ack of yield* link.server.drain) publisher.control(ack)
      truth.push(yield* session.tick({ 0: pushing(tick % 100 < 50 ? 1 : -1) }))
      const packet = publisher.snapshot(session.confirmed)
      if (packet) yield* link.server.send(packet)
      for (const delivery of yield* link.client.drain) {
        const update = receiver.receive(delivery)
        if (update._tag === "Stale") stale++
        if (update._tag === "Resync") resync++
        yield* link.client.send(update.reply)
        const latest = receiver.latest!
        const [mine] = truth[latest.tick]!.game.read(reef => reef.chart)
        assert.equal(latest.entities.find(row => row.id === "0")!.value.x, mine!.x)
      }
    }
    assert.ok(receiver.latest!.tick > 570)
    assert.ok(stale > 0 && resync > 0)
    assert.ok(link.upstream.lost > 0 && link.downstream.duplicated > 0)
  }), 4000)
