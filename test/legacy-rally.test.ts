/**
 * Rally on the old runtime. Every case here tests `Scene.define`, `Game.play`, `ClientHost` or a checkpoint of a
 * pending join, so it goes with them in phase 6; `test/rally.test.ts` carries what the kernel keeps.
 */
import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Deferred, Effect, Fiber, Layer } from "effect"
import { TestClock } from "effect/testing"
import { Replay } from "arcadekit/replay"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Game, Session, Scene } from "arcadekit"
import { ArenaLogic as Arena, Play, CancelSearch, Leave, Boost, type RallySession, Lobby, Matchmaking, OnlineArena, Party, RallyLogic as Rally } from "./legacy-rally.ts"

it.effect("the public Rally program releases searches before connecting and owns one view and party", () =>
  Effect.gen(function*() {
    const active = { party: 0, view: 0, search: 0, link: 0, server: 0 }
    const counts = { ...active }
    const track = (key: keyof typeof active) => Effect.acquireRelease(
      Effect.sync(() => { active[key]++; counts[key]++ }),
      () => Effect.sync(() => { active[key]-- })
    )
    let current!: () => RallySession | undefined
    let disconnect!: Effect.Effect<void>
    const notices: string[] = []
    const services = Layer.mergeAll(
      Layer.effect(Party, Effect.as(track("party"), { id: "a" })),
      Layer.succeed(Lobby, {
        notify: reason => Effect.sync(() => { notices.push(typeof reason === "string" ? reason : reason._tag) })
      }),
      Layer.succeed(Matchmaking, {
        find: group => Effect.gen(function*() {
          yield* track("search")
          const match = { match: "r" + counts.search, players: [group.id, "b"] }
          return { ...match, player: group.id, connect: Effect.gen(function*() {
            assert.equal(active.search, 0)
            yield* track("link")
            const [local, peer] = yield* Transport.pair()
            disconnect = peer.close
            const server = yield* ServerHost.start(OnlineArena, { map: "circuit" }, match)
            yield* Effect.forkScoped((yield* server.claim({ player: group.id }).pipe(Effect.orDie)).serve(peer).pipe(
              Effect.ensuring(Effect.sync(() => { active.server-- }))
            ))
            active.server++
            counts.server++
            return local
          }) }
        })
      })
    )
    const view: Game.View<RallySession> = read => Effect.andThen(track("view"), Effect.sync(() => { current = read }))
    const application: Effect.Effect<void, Session.TickFailed> =
      Game.play(view, Session.start(Rally, {})).pipe(Effect.provide(services))
    const run = yield* Effect.forkChild(application)
    yield* TestClock.adjust(50)
    const recording = yield* Replay.record(current()!)
    for (const end of ["finish", "disconnect", "interrupt"]) {
      const local = yield* current()!.read(s => s.current)
      assert.equal(local.hosted, undefined)
      yield* current()!.send(Rally, new Play({ playlist: "race" }))
      yield* TestClock.adjust(100)
      const match = current()!
      assert.equal(yield* match.read(s => s.current.hosted), true)
      const ticket = yield* match.player(Arena).send(new Boost())
      yield* TestClock.adjust(200)
      assert.ok((yield* ticket.awaitConfirmed).tick > 0)
      if (end === "interrupt") {
        const program = Rally
        const tape = yield* recording.stop
        const replay = yield* Replay.verify(program, yield* Replay.decode(Replay.encode(tape)))
        assert.equal(replay.state.current.hosted, true)
        const saved = yield* match.checkpoint
        const restored = yield* Session.restore(Rally, saved).pipe(Effect.provideService(Party, { id: "a" }),
          Effect.provideService(Matchmaking, { find: () => Effect.die("Must not reconnect") }),
          Effect.provideService(Lobby, { notify: () => Effect.void }))
        assert.equal(yield* restored.read(s => s.current.hosted), undefined)
        assert.equal(yield* restored.read(s => s.current.state.tick), 0)
        yield* Fiber.interrupt(run)
        break
      }
      yield* (end === "finish" ? match.send(Rally, new Leave()) : disconnect)
      yield* TestClock.adjust(50)
      assert.notEqual(local.id, yield* current()!.read(s => s.current.id))
      assert.deepEqual(active, { party: 1, view: 1, search: 0, link: 0, server: 0 })
    }
    assert.equal(current(), undefined)
    assert.deepEqual(notices, ["TransportFailure"])
    assert.deepEqual(counts, { party: 1, view: 1, search: 3, link: 3, server: 3 })
    assert.deepEqual(active, { party: 0, view: 0, search: 0, link: 0, server: 0 })
  }))

it.effect("a save during search keeps practice and abandons the request", () =>
  Effect.scoped(Effect.gen(function*() {
    let calls = 0
    let releases = 0
    const services = Layer.mergeAll(
      Layer.succeed(Party, { id: "a" }),
      Layer.succeed(Lobby, { notify: () => Effect.void }),
      Layer.succeed(Matchmaking, { find: () => Effect.acquireRelease(
        Effect.sync(() => ++calls),
        () => Effect.sync(() => { releases++ })
      ).pipe(Effect.andThen(Effect.never)) })
    )
    const first = yield* Session.open(Rally, {}).pipe(Effect.provide(services))
    const second = yield* Session.open(Rally, {}).pipe(Effect.provide(services))
    for (const game of [first, second]) {
      yield* game.send(Rally, new Play({ playlist: "race" }))
      yield* game.step()
    }
    const before = yield* first.read(s => s.current)
    yield* first.player(Arena).send(new Boost())
    const frame = (yield* first.step()).state
    assert.equal(frame.current.id, before.id)
    assert.notEqual(frame.pending, undefined)
    yield* second.send(Rally, new CancelSearch())
    assert.equal((yield* second.step()).state.pending, undefined)
    assert.equal(releases, 1)
    const saved = yield* first.checkpoint
    const restored = yield* Session.restore(Rally, saved).pipe(Effect.provide(services))
    assert.equal(yield* restored.checkpoint, saved)
    assert.equal((yield* restored.step()).state.pending, undefined)
    assert.equal(calls, 2)
    yield* first.stop
    assert.equal(releases, 2)
  })))

it.effect("only a committed join can replace practice, even when both maps have identical props", () =>
  Effect.scoped(Effect.gen(function*() {
    const arena = Scene.child(Arena, { props: { map: "training" } })
    const attempts: Deferred.Deferred<void, "Failed">[] = []
    const join = Effect.gen(function*() {
      const gate = yield* Deferred.make<void, "Failed">()
      attempts.push(gate)
      yield* Deferred.await(gate)
      return yield* Session.open(Arena, { map: "training" })
    })
    const Root = Scene.define({
      name: "Root", clock: Arena.spec.clock, messages: [Play, CancelSearch], children: () => ({ arena })
    }).logic({
      update: {
        Play: $ => $.run(arena.join(join)),
        CancelSearch: $ => $.run(arena.cancelJoin())
      }
    })
    const game = yield* Session.open(Root, {})
    const initial = yield* game.read(s => s.current)
    const start = Effect.andThen(game.send(Root, new Play({ playlist: "race" })), game.step())
    yield* start
    yield* Deferred.fail(attempts[0]!, "Failed")
    yield* Effect.yieldNow
    assert.equal((yield* game.step()).state.lastTransition?._tag, "TransitionFailed")
    yield* start
    yield* Deferred.succeed(attempts[1]!, undefined)
    yield* Effect.yieldNow
    yield* game.send(Root, new CancelSearch())
    assert.equal((yield* game.step()).state.current.id, initial.id)
    yield* start
    yield* Deferred.succeed(attempts[2]!, undefined)
    yield* Effect.yieldNow
    assert.ok((yield* game.step()).state.current.hosted)
    assert.equal(yield* Effect.isFailure(game.player(Arena, { instance: initial.id }).send(new Boost())), true)
    const restored = yield* Session.restore(Root, yield* game.checkpoint)
    assert.equal(yield* restored.read(s => s.current.hosted), undefined)
    assert.equal(attempts.length, 3)
  })))
