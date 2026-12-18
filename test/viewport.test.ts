import assert from "node:assert/strict"
import { test } from "vitest"
import { Deferred, Effect, Fiber, Layer } from "effect"
import { Game } from "arcadekit"
import { Arena, Online, Rally, Solo } from "./rally-fixture.ts"
import type { ArenaSession } from "./rally-fixture.ts"

test("the solo app needs only a local provider", async () => {
  const Local = Layer.succeed(Arena, {
    view: () => Effect.void,
    practice: Effect.succeed({ score: Effect.succeed(0), awaitExit: Effect.void })
  })
  const run: Effect.Effect<void> = Solo.pipe(Effect.provide(Local))
  await Effect.runPromise(run)
})

test("cancel, fail a join, finish, disconnect and queue again with one party", async () => {
  const events: string[] = []
  let foreground!: () => ArenaSession | undefined
  let count = 0
  const session = <E>(label: string, exit: Effect.Effect<void, E>) => Effect.acquireRelease(
    Effect.sync(() => {
      events.push("prepare " + label)
      return { score: Effect.succeed(label === "practice" ? 0 : 1), awaitExit: exit }
    }),
    () => Effect.sync(() => { events.push("close " + label) })
  )

  const Local = Layer.succeed(Arena, {
    view: current => Effect.sync(() => { foreground = current }),
    practice: session("practice", Effect.never)
  })
  const Network = Layer.succeed(Online, {
    openParty: Effect.acquireRelease(
      Effect.sync(() => { events.push("open party"); return { id: "p" } }),
      () => Effect.sync(() => { events.push("close party") })
    ),
    next: party => Effect.sync(() => {
      assert.equal(party.id, "p")
      return count < 4 ? "Doubles" as const : "Quit" as const
    }),
    find: () => Effect.gen(function*() {
      assert.equal(yield* Effect.orDie(foreground()!.score), 0)
      count++
      yield* Effect.addFinalizer(() => Effect.sync(() => { events.push("release search") }))
      return count === 1 ? undefined : { seat: "a" }
    }),
    join: () => Effect.gen(function*() {
      assert.equal(yield* Effect.orDie(foreground()!.score), 0)
      const ready = yield* session("match", count === 4 ? Effect.fail("Disconnected" as const) : Effect.void)
      if (count === 2) return yield* Effect.fail("JoinFailed" as const)
      return ready
    }),
    notify: problem => Effect.sync(() => { events.push(problem) })
  })
  const run: Effect.Effect<void, "Offline"> = Rally.pipe(Effect.provide(Layer.merge(Local, Network)))
  await Effect.runPromise(run)
  assert.deepEqual(events, [
    "open party", "prepare practice",
    "release search",
    "release search", "prepare match", "close match", "JoinFailed",
    "release search", "prepare match", "close practice", "prepare practice", "close match",
    "release search", "prepare match", "close practice", "prepare practice", "close match", "Disconnected",
    "close practice", "close party"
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
