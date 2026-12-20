import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Cause, Effect, Exit, Fiber } from "effect"
import { Replica } from "arcadekit/replication"
import { ServerHost } from "arcadekit/server"
import { TestNetwork } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { ChartView, Expedition, Reef, survey } from "../examples/replication/replication.ts"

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

it.effect("bad network settings are rejected before endpoints are exposed", () => Effect.gen(function*() {
  for (const invalid of [{ loss: -0.1 }, { duplicate: 1.1 }, { jitter: NaN }, { seed: -1 },
    { latency: 0.5 }, { upstream: { loss: Infinity } }, { capacity: 0 }]) {
    const exit = yield* Effect.exit(TestNetwork.pair(invalid))
    assert.ok(Exit.isFailure(exit))
    assert.ok(Cause.squash(exit.cause) instanceof RangeError)
  }
}))

it.effect("a server, replica and player input use the link through the public transport contract", () =>
  Effect.gen(function*() {
    const link = yield* TestNetwork.pair({ latency: 2 })
    const server = yield* ServerHost.open(Expedition, {}, { match: "test", replication: survey })
    yield* Effect.forkScoped((yield* server.claim({ player: "amber" })).serve(link.server), { startImmediately: true })
    yield* server.advance
    const opening = yield* Effect.forkScoped(Replica.player(ChartView, Expedition, "amber", link.client))
    while (!link.downstream.inFlight) yield* Effect.yieldNow
    link.advance(2)
    const client = yield* Fiber.join(opening)
    yield* client.send(2, { x: 1 })
    assert.equal(link.upstream.inFlight, 2)
    link.advance(2)
    while ((yield* server.stats).peers[0]?.received !== 1) yield* Effect.yieldNow
    for (let i = 0; i < 3; i++) yield* server.advance
    while (!link.downstream.inFlight) yield* Effect.yieldNow
    link.advance(2)
    const view = yield* client.next
    assert.equal(view.tick, 4)
    assert.equal(client.stats.delta, 1)
    assert.equal(view.entities.find(row => row.id === "amber")!.value.x, 306)
    yield* server.stop
    assert.equal(link.closed, true)
  }), 4000)

it.effect("replica views converge despite loss, jitter, duplication and a temporary outage", () =>
  Effect.gen(function*() {
    const link = yield* TestNetwork.pair({ seed: 3, latency: 3, jitter: 3, loss: 0.2, duplicate: 0.25, reorder: true })
    const pub = survey.open("test", "amber"), receiver = Replica.receiver(ChartView, { player: "amber", history: 2 })
    let state = Reef.initial({})
    const states = [state]
    let stale = 0, resync = 0
    for (let i = 1; i <= 600; i++) {
      if (i === 120 || i === 160) link.partition(i === 120)
      link.advance()
      for (const ack of yield* link.server.drain) pub.control(ack)
      state = Reef.step(state, { input: { x: i % 100 < 50 ? 1 : -1 } }).state
      states.push(state)
      const packet = pub.snapshot(state)
      if (packet) yield* link.server.send(packet)
      for (const delivery of yield* link.client.drain) {
        const update = receiver.receive(delivery)
        if (update._tag === "Stale") stale++
        if (update._tag === "Resync") resync++
        yield* link.client.send(update.reply)
        const latest = receiver.latest!
        const expected = states[latest.tick]!.model.amber
        assert.equal(latest.entities.find(row => row.id === "amber")!.value.x, expected.x)
        assert.equal(latest.owner?.target, expected.target)
      }
    }
    assert.ok(receiver.latest!.tick > 570)
    assert.ok(stale > 0 && resync > 0)
    assert.ok(link.upstream.lost > 0 && link.downstream.duplicated > 0)
  }), 4000)
