import assert from "node:assert/strict"
import { test } from "vitest"
import { Deferred, Effect, Fiber } from "effect"
import { Game } from "arcadekit"

// The viewport remains available to custom hosts without a Scene or network dependency.
test("a custom host can drive a single scoped player", async () => {
  let mounted = false
  const view: Game.View<{ score: number }> = () => Effect.sync(() => { mounted = true })
  const run = Game.play(view, Effect.succeed({ score: 0, awaitExit: Effect.void }))
  await Effect.runPromise(run)
  assert.equal(mounted, true)
})

test("a failed custom viewport replacement leaves the current player active", async () => {
  const events: string[] = []
  const session = (name: string) => Effect.acquireRelease(
    Effect.sync(() => { events.push("open " + name); return name }),
    () => Effect.sync(() => { events.push("close " + name) })
  )
  let current!: () => string | undefined
  const view: Game.View<string> = read => Effect.sync(() => { current = read })
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const screen = yield* Game.viewport(view)
    yield* screen.show(session("local"))
    const failed = Effect.andThen(session("failed"), Effect.fail("bad snapshot"))
    assert.equal(yield* Effect.flip(screen.show(failed)), "bad snapshot")
    assert.equal(current(), "local")
    yield* screen.show(session("joined"))
    assert.equal(current(), "joined")
    yield* screen.show(session("fresh"))
    assert.equal(current(), "fresh")
  })))
  assert.equal(current(), undefined)
  assert.deepEqual(events, [
    "open local", "open failed", "close failed", "open joined", "close local",
    "open fresh", "close joined", "close fresh"
  ])
})

test("interruption during preparation preserves the old session and releases the candidate", { timeout: 2000 }, async () => {
  let finalized = 0
  let current!: () => string | undefined
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const view: Game.View<string> = read => Effect.sync(() => { current = read })
    const screen = yield* Game.viewport(view)
    yield* screen.show(Effect.succeed("practice"))
    const started = yield* Deferred.make<void>()
    const loading = yield* Effect.forkChild(screen.show(Effect.gen(function*() {
      yield* Effect.addFinalizer(() => Effect.sync(() => { finalized++ }))
      yield* Deferred.succeed(started, undefined)
      return yield* Effect.never
    })))
    yield* Deferred.await(started)
    yield* Fiber.interrupt(loading)
    assert.equal(finalized, 1)
    assert.equal(current(), "practice")
    yield* screen.show(Effect.succeed("round two"))
    assert.equal(current(), "round two")
  })))
  assert.equal(current(), undefined)
})

test("concurrent replacements serialize and detach input before slow teardown", async () => {
  const events: string[] = []
  let current!: () => string | undefined
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const screen = yield* Game.viewport<string, never, never>(read => Effect.sync(() => { current = read }))
    const closing = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const stage = (label: string) => Effect.acquireRelease(
      Effect.sync(() => { events.push("prepare " + label); return label }),
      () => Effect.gen(function*() {
        assert.equal(current(), undefined)
        if (label === "first") {
          yield* Deferred.succeed(closing, undefined)
          yield* Deferred.await(release)
        }
        events.push("release " + label)
      })
    )
    yield* screen.show(stage("first"))
    const second = yield* Effect.forkChild(screen.show(stage("second")))
    yield* Deferred.await(closing)
    const third = yield* Effect.forkChild(screen.show(stage("third")), { startImmediately: true })
    yield* Effect.yieldNow
    assert.deepEqual(events, ["prepare first", "prepare second"])
    assert.equal(current(), undefined)
    yield* Deferred.succeed(release, undefined)
    assert.equal(yield* Fiber.join(second), "second")
    assert.equal(yield* Fiber.join(third), "third")
    assert.equal(current(), "third")
  })))
  assert.deepEqual(events, ["prepare first", "prepare second", "release first", "prepare third", "release second", "release third"])
})

test("viewport shutdown interrupts a show owned by an outside caller and blocks later shows", async () => {
  let released = 0, late = 0
  await Effect.runPromise(Effect.gen(function*() {
    const [screen, loading] = yield* Effect.scoped(Effect.gen(function*() {
      const screen = yield* Game.viewport<string, never, never>(() => Effect.void)
      const started = yield* Deferred.make<void>()
      const loading = yield* Effect.forkChild(screen.show(Effect.gen(function*() {
        yield* Effect.addFinalizer(() => Effect.sync(() => { released++ }))
        yield* Deferred.succeed(started, undefined)
        return yield* Effect.never
      })))
      yield* Deferred.await(started)
      return [screen, loading] as const
    }))
    assert.equal((yield* Fiber.await(loading))._tag, "Failure")
    assert.equal(released, 1)
    const exit = yield* Effect.exit(screen.show(Effect.sync(() => { late++; return "late" })))
    assert.equal(exit._tag, "Failure")
    assert.equal(late, 0)
  }))
})
