import { strict as assert } from "node:assert"
import { test } from "node:test"
import { Cause, Context, Deferred, Effect, type Scope } from "effect"
import { Game, Route, Scene } from "arcadekit"
import { Race } from "../examples/race.ts"
import { Lobby, Pause, Relay, Results, RunRequested, Start } from "../examples/relay.ts"

const run = <E>(program: Effect.Effect<void, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(program).pipe(Effect.timeout("3 seconds")))

class Log extends Context.Service<Log, { write: (line: string) => void }>()("test/Log") {}

test("loading uses the opening services, leaves the source live and commits at the next boundary", () =>
  run(Effect.gen(function*() {
    const gate = yield* Deferred.make<void>()
    const log: string[] = []
    const game = Relay.pipe(
      Game.withPreparation(Scene.prepare(Lobby, Effect.acquireRelease(
        Effect.sync(() => { log.push("open lobby") }),
        () => Effect.sync(() => { log.push("close lobby") })
      ))),
      Game.withPreparation(Scene.prepare(Race, state => Effect.gen(function*() {
        const service = yield* Log
        yield* Effect.acquireRelease(
          Effect.sync(() => service.write("open " + state.props.runId)),
          () => Effect.sync(() => service.write("close race"))
        )
        yield* Deferred.await(gate)
      })))
    )
    const match = yield* Game.open(game, {}).pipe(Effect.provideService(Log, { write: v => log.push(v) }))
    const move = yield* match.transition(Scene.replace(Race, { runId: "r7" }))
    for (let i = 0; i < 3; i++) yield* match.step()
    const loading = yield* match.read(s => s)
    assert.equal(loading.pending, move.key)
    assert.equal(loading.current.name, "Lobby")
    assert.equal(loading.current.state.tick, 3)
    assert.deepEqual(log, ["open lobby", "open r7"])
    yield* Deferred.succeed(gate, undefined)
    yield* move.awaitReady
    assert.equal(yield* match.read(s => s.current.name), "Lobby")
    const first = yield* match.step()
    yield* move.awaitCommitted
    assert.equal(first.state.pending, undefined)
    assert.equal(first.state.current.name, "Race")
    assert.equal(first.state.current.state.tick, 0)
    assert.deepEqual(log, ["open lobby", "open r7", "close lobby"])
    yield* match.stop
    assert.deepEqual(log, ["open lobby", "open r7", "close lobby", "close race"])
  })))

test("a failed routed load cleans up, preserves the old scene and can be retried", () =>
  run(Effect.gen(function*() {
    const failure = { code: 404 }
    let cleaned = 0
    const prepare = Scene.prepare(Race, state => Effect.gen(function*() {
      yield* Effect.addFinalizer(() => Effect.sync(() => { cleaned++ }))
      if (state.props.runId === "bad") return yield* Effect.fail(failure)
    }))
    const match = yield* Game.open(Relay.pipe(Game.withPreparation(prepare)), {})
    const lobby = yield* match.read(s => s.current.id)
    yield* match.send(Lobby, new Start({ runId: "bad" }))
    const state = (yield* match.step()).state
    assert.ok(state.lastTransition instanceof Game.TransitionFailed)
    assert.deepEqual(Cause.squash(state.lastTransition.cause), failure)
    assert.equal(state.current.id, lobby)
    assert.equal(cleaned, 1)
    yield* match.send(Lobby, new Start({ runId: "fixed" }))
    const next = (yield* match.step()).state
    assert.equal(next.current.name, "Race")
    assert.equal(next.lastTransition?._tag, "Applied")
    yield* match.stop
    assert.equal(cleaned, 2)
  })))

test("superseding a load interrupts its work and a late completion cannot steal focus", () =>
  run(Effect.gen(function*() {
    const blocked = yield* Deferred.make<void>()
    const finalized = yield* Deferred.make<void>()
    let interrupted = false
    const prepare = Scene.prepare(Race, ({ props }) => props.runId === "cancel"
      ? Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => { interrupted = true })))
      : Effect.gen(function*() {
          yield* Effect.addFinalizer(() => Deferred.succeed(finalized, undefined))
          yield* Effect.uninterruptible(Deferred.await(blocked))
        }))
    const match = yield* Game.open(Relay.pipe(Game.withPreparation(prepare)), {})
    const first = yield* match.transition(Scene.replace(Race, { runId: "cancel" }))
    const second = yield* match.transition(Scene.replace(Race, { runId: "late" }))
    assert.ok((yield* Effect.flip(first.awaitCommitted)) instanceof Game.Superseded)
    assert.ok(interrupted)
    const third = yield* match.transition(Scene.push(Pause, {}))
    assert.ok((yield* Effect.flip(second.awaitReady)) instanceof Game.Superseded)
    assert.ok((yield* Effect.flip(second.awaitCommitted)) instanceof Game.Superseded)
    yield* match.step()
    yield* third.awaitCommitted
    yield* Deferred.succeed(blocked, undefined)
    yield* Deferred.await(finalized)
    const now = (yield* match.step()).state
    assert.equal(now.current.name, "Pause")
    assert.equal(now.lastTransition?.key, third.key)
    assert.deepEqual(now.scenes.map(s => s.name), ["Lobby", "Pause"])
  })))

test("a prepared but uncommitted scene closes when replaced and input order wins route conflicts", () =>
  run(Effect.gen(function*() {
    const released: string[] = []
    const game = Relay.pipe(Game.withPreparation(Scene.prepare(Race, ({ props }) =>
      Effect.addFinalizer(() => Effect.sync(() => { released.push(props.runId) })))))
    const match = yield* Game.open(game, {})
    const old = yield* match.transition(Scene.replace(Race, { runId: "old" }))
    yield* old.awaitReady
    yield* match.send(Lobby, new Start({ runId: "first" }))
    yield* match.send(Lobby, new Start({ runId: "second" }))
    const now = (yield* match.step()).state
    assert.deepEqual(now.current.state.props, { runId: "first" })
    assert.ok((yield* Effect.flip(old.awaitCommitted)) instanceof Game.Superseded)
    assert.deepEqual(released, ["old"])
    yield* match.stop
    assert.deepEqual(released, ["old", "first"])
  })))

test("a failed initial preparation releases resources before returning an error", () =>
  run(Effect.gen(function*() {
    let cleaned = false
    const game = Relay.pipe(Game.withPreparation(Scene.prepare(Lobby, Effect.gen(function*() {
      yield* Effect.addFinalizer(() => Effect.sync(() => { cleaned = true }))
      return yield* Effect.fail("offline" as const)
    }))))
    assert.equal(yield* Effect.flip(Game.open(game, {})), "offline")
    assert.ok(cleaned)
  })))

test("closing the outer scope cancels an outstanding load and settles both waits", async () => {
  let cleaned = 0
  const ticket = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const prep = Scene.prepare(Race, Effect.gen(function*() {
      yield* Effect.addFinalizer(() => Effect.sync(() => { cleaned++ }))
      yield* Effect.never
    }))
    const match = yield* Game.open(Relay.pipe(Game.withPreparation(prep)), {})
    return yield* match.transition(Scene.push(Race, { runId: "end" }))
  })))
  assert.equal(cleaned, 1)
  assert.ok(Effect.runSync(Effect.flip(ticket.awaitReady)) instanceof Game.Closed)
  assert.ok(Effect.runSync(Effect.flip(ticket.awaitCommitted)) instanceof Game.Closed)
})

test("bad props, an unknown destination, duplicate instances and an invalid pop are recoverable", () =>
  run(Effect.gen(function*() {
    const match = yield* Game.open(Relay, {})
    for (const move of [
      Scene.replace(Race, { runId: 42 } as never), Scene.push(Lobby, {}), Scene.pop(),
      Scene.pause(Results), Scene.stop(Lobby)
    ]) {
      const ticket = yield* match.transition(move)
      assert.ok((yield* Effect.flip(ticket.awaitReady)) instanceof Game.TransitionFailed)
      assert.equal((yield* match.step()).state.current.id, 1)
      assert.ok((yield* Effect.flip(ticket.awaitCommitted)) instanceof Game.TransitionFailed)
    }
    const dynamic = Game.make({ name: "Dynamic", scenes: [Lobby], initial: Lobby, routes: [
      Route.on(Lobby, RunRequested, () => Scene.replace(Race, { runId: "unknown" })) as never
    ] })
    const bad = yield* Game.open(dynamic, {})
    yield* bad.send(Lobby, new Start({ runId: "test" }))
    assert.ok((yield* bad.step()).state.lastTransition instanceof Game.TransitionFailed)
  })))

test("retiring an instance does not block the next tick and shutdown joins its finalizer", () =>
  run(Effect.gen(function*() {
    const released = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const prepare = Scene.prepare(Lobby, Effect.addFinalizer(() => Effect.gen(function*() {
      yield* Deferred.await(release)
      yield* Deferred.succeed(released, undefined)
    })))
    const match = yield* Game.open(Relay.pipe(Game.withPreparation(prepare)), {})
    yield* match.transition(Scene.replace(Race, { runId: "race" }))
    yield* match.step()
    assert.equal((yield* match.step()).state.current.state.tick, 1)
    assert.equal(yield* Deferred.isDone(released), false)
    const stopping = yield* Effect.forkChild(match.stop, { startImmediately: true })
    assert.equal(stopping.pollUnsafe(), undefined)
    yield* Deferred.succeed(release, undefined)
    yield* match.awaitExit
    assert.ok(yield* Deferred.isDone(released))
  })))
