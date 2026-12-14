import { strict as assert } from "node:assert"
import { test } from "node:test"
import { Deferred, Effect, Fiber, Schema, type Scope, Stream } from "effect"
import { Game, Policy, Scene, Tick } from "arcadekit"
import { Boost, Boosted, CoolingDown, Race } from "../examples/race.ts"
import { Ranked, Scores, Unavailable } from "../examples/ranked.ts"

const props = { runId: "local" }
const base = Game.fromScene(Race)
const run = <E>(program: Effect.Effect<void, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(program).pipe(Effect.timeout("3 seconds")))

test("enqueue is bounded and each ticket confirms the corresponding outcome", () =>
  run(Effect.gen(function*() {
    const session = yield* Game.open(base, props, { inputCapacity: 2 })
    const a = yield* session.send(new Boost())
    const b = yield* session.send(new Boost())
    assert.ok((yield* Effect.flip(session.send(new Boost()))) instanceof Game.InputFull)
    assert.equal(yield* session.read(s => s.tick), 0)
    const frame = yield* session.step()
    assert.equal(yield* a.awaitConfirmed, frame.receipts[0])
    assert.equal(yield* b.awaitConfirmed, frame.receipts[1])
    assert.deepEqual(yield* b.awaitConfirmed, {
      _tag: "Rejected", tick: 1, action: new Boost(), reason: new CoolingDown({ remaining: 30 })
    })
    const pending = yield* session.send(new Boost())
    yield* session.stop
    yield* session.stop
    yield* session.awaitExit
    assert.ok((yield* Effect.flip(pending.awaitConfirmed)) instanceof Game.Closed)
    assert.ok((yield* Effect.flip(session.step())) instanceof Game.Closed)
    assert.ok((yield* Effect.flip(session.send(new Boost()))) instanceof Game.Closed)
    assert.ok((yield* Effect.flip(session.read(s => s.tick))) instanceof Game.Closed)
  })))

test("policies obtain services from the caller and publish the finish once", () =>
  run(Effect.gen(function*() {
    const output: unknown[] = []
    const done = yield* Deferred.make<void>()
    const session = yield* Game.open(Ranked, props).pipe(Effect.provideService(Scores, {
      submit: result => Effect.gen(function*() {
        output.push(result)
        yield* Deferred.succeed(done, undefined)
      })
    }))
    for (let t = 1; t <= 105; t++) {
      if (t === 1 || t === 31) yield* session.send(new Boost())
      yield* session.step()
    }
    yield* Deferred.await(done)
    assert.deepEqual(output, [{ runId: "local", ticks: 76, key: "race-result/local" }])
    assert.equal(yield* session.read(s => s.tick), 105)
  })))

test("a slow policy never suspends the tick and a full queue leaves the next tick intact", () =>
  run(Effect.gen(function*() {
    const started = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const processed = yield* Deferred.make<void>()
    const order: string[] = []
    const first = Policy.on(Race, Boosted).make(({ tick }) => Effect.gen(function*() {
      order.push(`a${tick}`)
      yield* Deferred.succeed(started, undefined)
      yield* Deferred.await(release)
    }))
    const second = Policy.on(Race, Boosted).make(({ tick }) => Effect.gen(function*() {
      order.push(`b${tick}`)
      if (tick === 31) yield* Deferred.succeed(processed, undefined)
    }))
    const game = base.pipe(Game.withPolicy(first), Game.withPolicy(second))
    const session = yield* Game.open(game, props, { policyCapacity: 1 })
    const one = yield* session.send(new Boost())
    yield* session.step()
    yield* Deferred.await(started)
    assert.equal((yield* one.awaitConfirmed)._tag, "Accepted")
    for (let i = 0; i < 29; i++) yield* session.step()
    yield* session.send(new Boost())
    yield* session.step()
    const three = yield* session.send(new Boost())
    assert.ok((yield* Effect.flip(session.step())) instanceof Game.PolicyBusy)
    assert.equal(yield* session.read(s => s.tick), 31)
    yield* Deferred.succeed(release, undefined)
    yield* Deferred.await(processed)
    yield* session.step()
    assert.equal((yield* three.awaitConfirmed).tick, 32)
    assert.deepEqual(order, ["a1", "b1", "a31", "b31"])
  })))

test("scope exit interrupts running work and closes pending tickets", async () => {
  let released = false
  const { session, ticket } = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const started = yield* Deferred.make<void>()
    const block = Policy.on(Race, Boosted).make(() =>
      Effect.andThen(Deferred.succeed(started, undefined), Effect.never).pipe(
        Effect.ensuring(Effect.sync(() => { released = true }))
      ))
    const session = yield* Game.open(base.pipe(Game.withPolicy(block)), props)
    yield* session.send(new Boost())
    yield* session.step()
    yield* Deferred.await(started)
    const ticket = yield* session.send(new Boost())
    return { session, ticket }
  })))
  assert.ok(released)
  await Effect.runPromise(session.awaitExit)
  assert.ok(Effect.runSync(Effect.flip(ticket.awaitConfirmed)) instanceof Game.Closed)
})

test("policy errors propagate to awaitExit and stop accepting input", () =>
  run(Effect.gen(function*() {
    const error = new Unavailable({ reason: "offline" })
    const session = yield* Game.open(Ranked, props).pipe(Effect.provideService(Scores, {
      submit: () => Effect.fail(error)
    }))
    for (let i = 0; i < 100; i++) yield* session.step()
    assert.equal(yield* Effect.flip(session.awaitExit), error)
    assert.ok((yield* Effect.flip(session.step())) instanceof Game.Closed)
  })))

test("a broken invariant stops the session with the previous checkpoint", () =>
  run(Effect.gen(function*() {
    const broken = Scene.define({
      name: "Broken", clock: Tick.fixed(30), model: Schema.Struct({ x: Schema.Int })
    }).logic({
      init: () => ({ x: 0 }),
      step: $ => $.evolve({ x: n => n + 1 }),
      invariants: { AtOrigin: m => m.x === 0 }
    })
    const session = yield* Game.open(Game.fromScene(broken), {})
    const start = yield* session.checkpoint
    const error = yield* Effect.flip(session.step())
    assert.ok(error instanceof Game.TickFailed)
    assert.equal(error.tick, 1)
    assert.ok(error.cause instanceof Scene.InvariantViolation)
    assert.equal(error.cause.rule, "AtOrigin")
    assert.equal(yield* session.checkpoint, start)
    assert.equal(yield* Effect.flip(session.awaitExit), error)
  })))

test("state streams start immediately, coalesce updates and end on stop", () =>
  run(Effect.gen(function*() {
    const session = yield* Game.open(base, props)
    const seen = yield* Effect.forkChild(
      Stream.runCollect(session.changes(s => s.model.charges)), { startImmediately: true }
    )
    yield* session.step()
    yield* session.send(new Boost())
    yield* session.step()
    yield* session.step()
    yield* session.stop
    assert.deepEqual(yield* Fiber.join(seen), [2, 1])
    const error = yield* Effect.flip(Stream.runDrain(session.events))
    assert.ok(error instanceof Game.Closed)
  })))

test("independent event subscribers see facts from their own subscription time", () =>
  run(Effect.gen(function*() {
    const session = yield* Game.open(base, props, { eventCapacity: 2 })
    const log = yield* Effect.forkChild(Stream.runCollect(session.events), { startImmediately: true })
    const hold = yield* Deferred.make<void>()
    const entered = yield* Deferred.make<void>()
    const stalled = yield* Effect.forkChild(Stream.runForEach(session.events, () =>
      Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(hold))
    ), { startImmediately: true })
    // The first subscriber drains its initial event. Let a third reader start late.
    yield* session.send(new Boost())
    yield* session.step()
    yield* Deferred.await(entered)
    const late = yield* Effect.forkChild(Stream.runCollect(session.events), { startImmediately: true })
    for (let i = 2; i <= 98; i++) {
      if (i === 88) yield* session.send(new Boost())
      yield* session.step()
    }
    yield* session.stop
    yield* Deferred.succeed(hold, undefined)
    yield* Fiber.join(stalled)
    const cursors = (yield* Fiber.join(log)).map(x => [x.tick, x.index, x.event._tag])
    assert.deepEqual(cursors, [[1, 0, "Boosted"], [88, 0, "Boosted"], [88, 1, "Finished"]])
    assert.deepEqual((yield* Fiber.join(late)).map(x => x.event._tag), ["Boosted", "Finished"])
  })))

test("an event stream reports lag at the exact missing cursor and the match continues", () =>
  run(Effect.gen(function*() {
    const session = yield* Game.open(base, props, { eventCapacity: 1 })
    const seen: string[] = []
    const reader = yield* Effect.forkChild(Effect.flip(Stream.runForEach(session.events, item =>
      Effect.sync(() => { seen.push(item.event._tag) })
    )), { startImmediately: true })
    for (let t = 1; t < 98; t++) yield* session.step()
    yield* session.send(new Boost())
    yield* session.step()
    const error = yield* Fiber.join(reader)
    assert.ok(error instanceof Game.Lagged)
    assert.deepEqual([error.tick, error.index], [98, 1])
    assert.deepEqual(seen, ["Boosted"])
    assert.equal((yield* session.step()).state.tick, 99)
  })))
