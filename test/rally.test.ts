import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Fiber, Layer } from "effect"
import { TestClock } from "effect/testing"
import { Replay } from "arcadekit/replay"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Game, Session, Simulation } from "arcadekit"
import { Arena, Play, Leave, Boost, type RallySession, Lobby, Matchmaking, OnlineArena, Party, Rally } from "../examples/rally.ts"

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
            yield* Effect.forkScoped(server.serve(group.id, peer).pipe(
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
    const application: Effect.Effect<void, Simulation.TickFailed> =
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
      assert.equal((yield* ticket.awaitConfirmed)._tag, "Accepted")
      if (end === "interrupt") {
        const program = Simulation.fromScene(Rally)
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
