import assert from "node:assert/strict"
import test from "node:test"
import { Effect, Fiber } from "effect"
import { WorkerHost } from "arcadekit/worker"
import { Current, Turn, Turned, project } from "../examples/worker.ts"
import { Starfall, Paint } from "../examples/timers.ts"

test("transferred buffers, typed events and checkpoints agree with local simulation", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { port1, port2 } = new MessageChannel()
    const detach = WorkerHost.serve(Current, port1, { project })
    yield* Effect.addFinalizer(() => Effect.sync(() => { detach(); port1.close() }))
    const host = yield* WorkerHost.open(Current, port2, { props: {}, seed: 86 })
    let local = Current.initial({}, { seed: 86 }), previous = host.initial
    for (let i = 0; i < 90; i++) {
      const batch = { input: { dive: Math.sin(i) }, actions: i % 9 === 0 ? [new Turn()] : [] }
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
    assert.equal((yield* Effect.flip(host.step({ input: { dive: 9 } }))).reason, "invalid")
    assert.equal((yield* host.step()).tick, 91)
    yield* host.stop
    assert.equal((yield* Effect.flip(host.checkpoint)).reason, "closed")
  }))))

test("checkpoint handoff preserves timers and random streams", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { port1, port2 } = new MessageChannel()
    const detach = WorkerHost.serve(Starfall, port1)
    yield* Effect.addFinalizer(() => Effect.sync(() => { detach(); port1.close() }))
    let state = Starfall.initial({}, { seed: 44 })
    for (let i = 0; i < 35; i++) state = Starfall.step(state).state
    const host = yield* WorkerHost.open(Starfall, port2, { checkpoint: Starfall.checkpoint(state) })
    assert.equal(host.initial.tick, 35)
    const actions = [new Paint()]
    const frame = yield* host.step({ actions })
    assert.equal(frame.events.length, 2)
    assert.equal(yield* host.checkpoint, Starfall.checkpoint(Starfall.step(state, { actions }).state))
  }))))

test("rejects incompatible builds during handshake", async () => {
  const { port1, port2 } = new MessageChannel()
  const detach = WorkerHost.serve(Current, port1, { build: "old" })
  try {
    const failure = await Effect.runPromise(Effect.scoped(Effect.flip(
      WorkerHost.open(Current, port2, { props: {} }, { build: "new" }))))
    assert.equal(failure.reason, "remote")
    assert.match(failure.detail, /Incompatible/)
  } finally { detach(); port1.close() }
})

test("one outstanding frame, no orphaned worker after interruption", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { port1, port2 } = new MessageChannel()
    const detach = WorkerHost.serve(Current, port1)
    yield* Effect.addFinalizer(() => Effect.sync(() => port1.close()))
    const host = yield* WorkerHost.open(Current, port2, { props: {} })
    detach()
    const job = yield* Effect.forkScoped(host.step(), { startImmediately: true })
    assert.equal((yield* Effect.flip(host.step())).reason, "busy")
    yield* Fiber.interrupt(job)
    assert.equal((yield* Effect.flip(host.step())).reason, "closed")
  }))))

test("unresponsive endpoints time out", async () => {
  const { port1, port2 } = new MessageChannel()
  try {
    const failure = await Effect.runPromise(Effect.scoped(Effect.flip(
      WorkerHost.open(Current, port2, { props: {} }, { timeoutMs: 25 }))))
    assert.equal(failure.reason, "timeout")
  } finally { port1.close() }
})
