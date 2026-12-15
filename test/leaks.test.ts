import assert from "node:assert/strict"
import test from "node:test"
import { Cause, Effect, Exit, Fiber, Latch, Scope } from "effect"
import { Asset } from "arcadekit/assets"
import { Leaks, TestNetwork } from "arcadekit/testing"

test("checks wait for child finalizers, scoped fibers and network shutdown before reporting", async () => {
  let active = 2
  const check = Leaks.check(t => Effect.gen(function*() {
    yield* t.acquireRelease("renderer", Effect.sync(() => ++active),
      () => Effect.andThen(Effect.yieldNow, Effect.sync(() => { active-- })))
    t.fiber("updates", yield* Effect.forkScoped(Effect.never))
    const link = yield* TestNetwork.pair()
    t.track("connection", () => !link.closed)
    const release = t.track("listener")
    release()
    release()
    assert.deepEqual(t.live.map(r => r.label), ["renderer", "updates", "connection"])
    return 42
  }), { resources: Effect.sync(() => active) })
  assert.equal(await Effect.runPromise(check), 42)
  assert.equal(await Effect.runPromise(check), 42)
  assert.equal(active, 2)
})

test("unreleased duplicates and counter growth retain identities and baseline counts", async () => {
  let listeners = 5
  const error = await Effect.runPromise(Effect.flip(Leaks.check(t => Effect.sync(() => {
    const first = t.track("canvas")
    t.track("canvas")
    t.track("timer")
    first()
    listeners += 2
  }), { listeners: Effect.sync(() => listeners) })))
  assert.ok(error instanceof Leaks.Failure)
  assert.deepEqual(error.open, [{ id: 2, label: "canvas" }, { id: 3, label: "timer" }])
  assert.deepEqual(error.growth, [{ label: "listeners", before: 5, after: 7 }])
  assert.match(error.message, /canvas #2, timer #3/)
})

test("real asset probes distinguish cached resources and pre-existing leases from escaped leases", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const store = yield* Asset.make({ fetch: async () => new Response("hello") })
    const probes = { leases: Effect.map(store.stats, stats => stats.leases) }
    const ref = Asset.text("/dialogue")
    yield* store.acquire(ref)
    assert.equal(yield* Leaks.check(() => store.acquire(ref), probes), "hello")
    const outer = yield* Effect.scope
    const error = yield* Effect.flip(Leaks.check(() => store.acquire(ref).pipe(Scope.provide(outer)), probes))
    assert.ok(error instanceof Leaks.Failure)
    assert.deepEqual(error.growth, [{ label: "leases", before: 1, after: 2 }])
  }))))

test("the original failure survives alongside a leak, including a failed release", async () => {
  const exit = await Effect.runPromiseExit(Leaks.check(t => Effect.gen(function*() {
    yield* t.acquireRelease("socket", Effect.succeed(1), () => Effect.die("release failed"))
    return yield* Effect.fail("test failed")
  })))
  assert.ok(Exit.isFailure(exit))
  const formatted = Cause.pretty(exit.cause)
  assert.match(formatted, /release failed/)
  assert.match(formatted, /test failed/)
  assert.match(formatted, /socket #1/)
})

test("external fibers are observed without being adopted and interrupted tests still check disposal", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const worker = yield* Effect.forkScoped(Effect.never)
    const error = yield* Effect.flip(Leaks.check(t => Effect.sync(() => t.fiber("worker", worker))))
    assert.deepEqual(error.open, [{ id: 1, label: "worker" }])
    assert.equal(worker.pollUnsafe(), undefined)
    const ready = Latch.makeUnsafe()
    let checks = 0, released = false
    const fiber = yield* Effect.forkScoped(Leaks.check(t => Effect.gen(function*() {
      t.track("device", () => { checks++; return !released })
      yield* Effect.addFinalizer(() => Effect.sync(() => { released = true }))
      yield* ready.open
      return yield* Effect.never
    })))
    yield* ready.await
    yield* Fiber.interrupt(fiber)
    assert.ok(released)
    assert.equal(checks, 1)
    const exit = yield* Fiber.await(fiber)
    assert.ok(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause))
  }))))
