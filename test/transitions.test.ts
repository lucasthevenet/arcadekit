import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Cause, Context, Deferred, Effect, Schema } from "effect"
import { Simulation, Session, Scene } from "arcadekit"
import { Race } from "../examples/race.ts"
import { Lobby, PauseRun, Relay, ReturnHome, Start, WindRelay } from "../examples/relay.ts"

class Log extends Context.Service<Log, { write: (line: string) => void }>()("test/Log") {}

it.effect("loading uses the opening services, leaves the source live and commits at the next boundary", () =>
  Effect.gen(function*() {
    const gate = yield* Deferred.make<void>()
    const log: string[] = []
    const game = Relay.pipe(
      Simulation.withPreparation(Scene.prepare(Lobby, Effect.acquireRelease(
        Effect.sync(() => { log.push("open lobby") }),
        () => Effect.sync(() => { log.push("close lobby") })
      ))),
      Simulation.withPreparation(Scene.prepare(Race, state => Effect.gen(function*() {
        const service = yield* Log
        yield* Effect.acquireRelease(
          Effect.sync(() => service.write("open " + state.props.runId)),
          () => Effect.sync(() => service.write("close race"))
        )
        yield* Deferred.await(gate)
      })))
    )
    const match = yield* Session.open(game, {}).pipe(Effect.provideService(Log, { write: v => log.push(v) }))
    yield* match.send(WindRelay, new Start({ runId: "r7" }))
    for (let i = 0; i < 3; i++) yield* match.step()
    const loading = yield* match.read(s => s)
    assert.ok(loading.pending)
    assert.equal(loading.current.name, "Lobby")
    assert.equal(loading.current.state.tick, 3)
    assert.deepEqual(log, ["open lobby", "open r7"])
    yield* Deferred.succeed(gate, undefined)
    yield* Effect.yieldNow
    assert.equal(yield* match.read(s => s.current.name), "Lobby")
    const first = yield* match.step()
    assert.equal(first.state.lastTransition?.key, loading.pending)
    assert.equal(first.state.pending, undefined)
    assert.equal(first.state.current.name, "Race")
    assert.equal(first.state.current.state.tick, 0)
    assert.deepEqual(log, ["open lobby", "open r7", "close lobby"])
    yield* match.stop
    assert.deepEqual(log, ["open lobby", "open r7", "close lobby", "close race"])
  }), 3000)

it.effect("a failed routed load cleans up, preserves the old scene and can be retried", () =>
  Effect.gen(function*() {
    const failure = { code: 404 }
    let cleaned = 0
    const prepare = Scene.prepare(Race, state => Effect.gen(function*() {
      yield* Effect.addFinalizer(() => Effect.sync(() => { cleaned++ }))
      if (state.props.runId === "bad") return yield* Effect.fail(failure)
    }))
    const match = yield* Session.open(Relay.pipe(Simulation.withPreparation(prepare)), {})
    const lobby = yield* match.read(s => s.current.id)
    yield* match.send(WindRelay, new Start({ runId: "bad" }))
    const state = (yield* match.step()).state
    assert.ok(state.lastTransition instanceof Session.TransitionFailed)
    assert.deepEqual(Cause.squash(state.lastTransition.cause), failure)
    assert.equal(state.current.id, lobby)
    assert.equal(cleaned, 1)
    yield* match.send(WindRelay, new Start({ runId: "fixed" }))
    const next = (yield* match.step()).state
    assert.equal(next.current.name, "Race")
    assert.equal(next.lastTransition?._tag, "Applied")
    yield* match.stop
    assert.equal(cleaned, 2)
  }), 3000)

it.effect("superseding a load interrupts its work and a late completion cannot steal focus", () =>
  Effect.gen(function*() {
    const blocked = yield* Deferred.make<void>()
    const finalized = yield* Deferred.make<void>()
    let interrupted = false
    const prepare = Scene.prepare(Race, ({ props }) => props.runId === "cancel"
      ? Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => { interrupted = true })))
      : Effect.gen(function*() {
          yield* Effect.addFinalizer(() => Deferred.succeed(finalized, undefined))
          yield* Effect.uninterruptible(Deferred.await(blocked))
        }))
    const match = yield* Session.open(Relay.pipe(Simulation.withPreparation(prepare)), {})
    const request = (runId: string) => Effect.andThen(match.send(WindRelay, new Start({ runId })), match.step())
    const first = (yield* request("cancel")).state.pending
    const second = (yield* request("late")).state.pending
    assert.ok(first && second && first !== second)
    assert.ok(interrupted)
    yield* match.send(WindRelay, new ReturnHome())
    yield* match.send(WindRelay, new PauseRun())
    const third = (yield* match.step()).state.lastTransition
    yield* Deferred.succeed(blocked, undefined)
    yield* Deferred.await(finalized)
    const now = (yield* match.step()).state
    assert.equal(now.current.name, "Pause")
    assert.equal(now.lastTransition?.key, third?.key)
    assert.deepEqual(now.scenes.map(s => s.name), ["WindRelay", "Lobby", "Pause"])
  }), 3000)

it.effect("only the final model of a tick acquires children", () =>
  Effect.gen(function*() {
    const acquired: string[] = []
    const game = Relay.pipe(Simulation.withPreparation(Scene.prepare(Race, ({ props }) =>
      Effect.sync(() => { acquired.push(props.runId) }))))
    const match = yield* Session.open(game, {})
    yield* match.send(WindRelay, new Start({ runId: "first" }))
    yield* match.send(WindRelay, new Start({ runId: "second" }))
    const now = (yield* match.step()).state
    assert.deepEqual(now.current.state.props, { runId: "second" })
    assert.deepEqual(acquired, ["second"])
  }), 3000)

it.effect("a failed initial preparation releases resources before returning an error", () =>
  Effect.gen(function*() {
    let cleaned = false
    const game = Relay.pipe(Simulation.withPreparation(Scene.prepare(Lobby, Effect.gen(function*() {
      yield* Effect.addFinalizer(() => Effect.sync(() => { cleaned = true }))
      return yield* Effect.fail("offline" as const)
    }))))
    assert.equal(yield* Effect.flip(Session.open(game, {})), "offline")
    assert.ok(cleaned)
  }), 3000)

it.effect("closing the outer scope cancels an outstanding child load", () => Effect.gen(function*() {
  let cleaned = 0
  yield* Effect.scoped(Effect.gen(function*() {
    const prep = Scene.prepare(Race, Effect.gen(function*() {
      yield* Effect.addFinalizer(() => Effect.sync(() => { cleaned++ }))
      yield* Effect.never
    }))
    const match = yield* Session.open(Relay.pipe(Simulation.withPreparation(prep)), {})
    yield* match.send(WindRelay, new Start({ runId: "end" }))
    assert.ok((yield* match.step()).state.pending)
  }))
  assert.equal(cleaned, 1)
}))

it.effect("invalid child props fail preparation and keep the previous instance playable", () =>
  Effect.gen(function*() {
    const Dynamic = Scene.define({
      name: "Dynamic", actions: [Start], model: Schema.Boolean,
      children: ({ model }) => ({
        lobby: !model && Scene.child(Lobby, { props: {} }),
        race: model && Scene.child(Race, { props: { runId: 42 } as never })
      })
    }).logic({ init: () => false, update: { Start: $ => $.set(true) } })
    const match = yield* Session.open(Dynamic, {})
    yield* match.send(Dynamic, new Start({ runId: "invalid" }))
    assert.ok((yield* match.step()).state.lastTransition instanceof Session.TransitionFailed)
    assert.equal((yield* match.step()).state.current.id, 2)
  }), 3000)

it.effect("retiring an instance does not block the next tick and shutdown joins its finalizer", () =>
  Effect.gen(function*() {
    const released = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const prepare = Scene.prepare(Lobby, Effect.addFinalizer(() => Effect.gen(function*() {
      yield* Deferred.await(release)
      yield* Deferred.succeed(released, undefined)
    })))
    const match = yield* Session.open(Relay.pipe(Simulation.withPreparation(prepare)), {})
    yield* match.send(WindRelay, new Start({ runId: "race" }))
    yield* match.step()
    assert.equal((yield* match.step()).state.current.state.tick, 1)
    assert.equal(yield* Deferred.isDone(released), false)
    const stopping = yield* Effect.forkChild(match.stop, { startImmediately: true })
    assert.equal(stopping.pollUnsafe(), undefined)
    yield* Deferred.succeed(release, undefined)
    yield* match.awaitExit
    assert.ok(yield* Deferred.isDone(released))
  }), 3000)
