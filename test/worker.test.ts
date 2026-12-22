import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Fiber } from "effect"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { WorkerHost } from "arcadekit/worker"
import { RaceLogic } from "../examples/harbor/index.ts"
import { Current, Turn, Turned, project } from "../examples/worker/worker.ts"
import { Starfall, Paint } from "../examples/timers/timers.ts"

it.live("transferred buffers, typed events and checkpoints agree with local simulation", () =>
  Effect.gen(function*() {
    const { port1, port2 } = new MessageChannel()
    const detach = WorkerHost.serve(Current, port1, { project })
    yield* Effect.addFinalizer(() => Effect.sync(() => { detach(); port1.close() }))
    const host = yield* WorkerHost.open(Current, port2, { props: {}, seed: 86 })
    let local = Current.initial({}, { seed: 86 }), previous = host.initial
    for (let i = 0; i < 90; i++) {
      const batch = { input: { dive: Math.sin(i) }, messages: i % 9 === 0 ? [new Turn()] : [] }
      const next = yield* host.step(batch, previous.buffer)
      assert.equal(previous.buffer!.byteLength, 0)
      const frame = Current.step(local, batch)
      local = frame.state
      if (i % 9 === 0) assert.ok(next.events[0] instanceof Turned)
      assert.deepEqual(next.events, frame.events)
      assert.equal(next.tick, local.tick)
      assert.deepEqual(next.buffer, project(local))
      previous = next
    }
    assert.equal(yield* host.checkpoint, Current.checkpoint(local))
    assert.equal((yield* Effect.flip(host.step({ input: { dive: NaN } }))).reason, "invalid")
    assert.equal((yield* host.step()).tick, 91)
    yield* host.stop
    assert.equal((yield* Effect.flip(host.checkpoint)).reason, "closed")
  }))

it.live("checkpoint handoff preserves timers and random streams", () =>
  Effect.gen(function*() {
    const { port1, port2 } = new MessageChannel()
    const detach = WorkerHost.serve(Starfall, port1)
    yield* Effect.addFinalizer(() => Effect.sync(() => { detach(); port1.close() }))
    let state = Starfall.initial({}, { seed: 44 })
    for (let i = 0; i < 35; i++) state = Starfall.step(state).state
    const host = yield* WorkerHost.open(Starfall, port2, { checkpoint: Starfall.checkpoint(state) })
    assert.equal(host.initial.tick, 35)
    const messages = [Starfall.local(new Paint())]
    const frame = yield* host.step({ messages })
    assert.equal(frame.events.length, 2)
    assert.equal(yield* host.checkpoint, Starfall.checkpoint(Starfall.step(state, { messages }).state))
  }))

it.live("rejects incompatible builds during handshake", () => Effect.gen(function*() {
  const { port1, port2 } = new MessageChannel()
  const detach = WorkerHost.serve(Current, port1, { build: "old" })
  try {
    const failure = yield* Effect.scoped(Effect.flip(
      WorkerHost.open(Current, port2, { props: {} }, { build: "new" })))
    assert.equal(failure.reason, "remote")
    assert.match(failure.detail, /Incompatible/)
  } finally { detach(); port1.close() }
}))

it.live("one outstanding frame, no orphaned worker after interruption", () =>
  Effect.gen(function*() {
    const { port1, port2 } = new MessageChannel()
    const detach = WorkerHost.serve(Current, port1)
    yield* Effect.addFinalizer(() => Effect.sync(() => port1.close()))
    const host = yield* WorkerHost.open(Current, port2, { props: {} })
    detach()
    const job = yield* Effect.forkScoped(host.step(), { startImmediately: true })
    assert.equal((yield* Effect.flip(host.step())).reason, "busy")
    yield* Fiber.interrupt(job)
    assert.equal((yield* Effect.flip(host.step())).reason, "closed")
  }))

it.live("unresponsive endpoints time out", () => Effect.gen(function*() {
  const { port1, port2 } = new MessageChannel()
  try {
    const failure = yield* Effect.scoped(Effect.flip(
      WorkerHost.open(Current, port2, { props: {} }, { timeoutMs: 25 })))
    assert.equal(failure.reason, "timeout")
  } finally { port1.close() }
}))

// Kernel sessions, phase 3 of design/rendering-api/PLAN.md: a worker hosts one over its own port.

it.live("a worker hosts a kernel session and its client converges over the port", () =>
  Effect.gen(function*() {
    const { port1, port2 } = new MessageChannel()
    yield* Effect.addFinalizer(() => Effect.sync(() => {
      port1.close()
      port2.close()
    }))
    const inside = yield* Transport.port(port1)
    const outside = yield* Transport.port(port2)
    const server = yield* SessionHost.host(
      Session.online(RaceLogic, { room: "harbor", seats: 1, props: { laps: 1 } }),
      { match: "harbor", signature: "harbor/1", checkpointInterval: 4 }
    )
    yield* server.serve("0", inside)
    const client = yield* SessionHost.join(RaceLogic, outside, {
      match: "harbor", signature: "harbor/1", player: "0"
    })

    for (let at = 0; at < 12; at++) {
      const before = server.session.confirmed.tick
      yield* client.tick()
      // A port delivers on the next turn of the event loop, so the host confirms a moment later.
      for (let tries = 0; tries < 100 && server.session.confirmed.tick === before; tries++) {
        yield* Effect.sleep("1 millis")
        yield* server.advance()
      }
    }
    for (let tries = 0; tries < 100 && client.session.confirmed.tick < 12; tries++) {
      yield* Effect.sleep("1 millis")
      yield* client.settle
    }
    assert.equal(server.session.confirmed.tick, 12)
    assert.equal(client.session.confirmed.tick, 12)
    assert.deepEqual(client.session.confirmed, server.session.confirmed)
  }))
