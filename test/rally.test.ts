import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Fiber, Layer, Queue } from "effect"
import { TestClock } from "effect/testing"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Boost, type Gameplay, Lobby, Matchmaking, OnlineArena, Party, Rally } from "../examples/rally.ts"

it.effect("the public Rally program releases searches before connecting and owns one view and party", () =>
  Effect.gen(function*() {
    const requests = yield* Queue.unbounded<"race">()
    const active = { party: 0, view: 0, search: 0, link: 0, server: 0 }
    const counts = { ...active }
    const track = (key: keyof typeof active) => Effect.acquireRelease(
      Effect.sync(() => { active[key]++; counts[key]++ }),
      () => Effect.sync(() => { active[key]-- })
    )
    let current!: () => Gameplay | undefined
    let disconnect!: Effect.Effect<void>
    const notices: string[] = []
    const services = Layer.mergeAll(
      Layer.succeed(Party, { open: Effect.as(track("party"), { id: "a" }) }),
      Layer.succeed(Lobby, {
        view: read => Effect.andThen(track("view"), Effect.sync(() => { current = read })),
        awaitPlay: Queue.take(requests),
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
    const application: Effect.Effect<void, "Unavailable"> = Rally.pipe(Effect.provide(services))
    const run = yield* Effect.forkChild(application)
    yield* TestClock.adjust(50)
    for (const end of ["finish", "disconnect", "interrupt"]) {
      const local = current()!
      assert.equal(yield* local.read(s => s.props.map), "training")
      yield* Queue.offer(requests, "race")
      yield* TestClock.adjust(50)
      const match = current()!
      assert.equal(yield* match.read(s => s.props.map), "circuit")
      const ticket = yield* match.player.send(new Boost())
      yield* TestClock.adjust(200)
      assert.equal((yield* ticket.awaitConfirmed)._tag, "Accepted")
      if (end === "interrupt") {
        yield* Fiber.interrupt(run)
        break
      }
      yield* (end === "finish" ? match.stop : disconnect)
      yield* TestClock.adjust(50)
      assert.notEqual(local, current())
      assert.deepEqual(active, { party: 1, view: 1, search: 0, link: 0, server: 0 })
    }
    assert.equal(current(), undefined)
    assert.deepEqual(notices, ["TransportFailure"])
    assert.deepEqual(counts, { party: 1, view: 1, search: 3, link: 3, server: 3 })
    assert.deepEqual(active, { party: 0, view: 0, search: 0, link: 0, server: 0 })
  }))
