import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Deferred, Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"
import { Game, type Player, Session } from "arcadekit"
import { ClientHost } from "arcadekit/client"
import type { Multiplayer } from "arcadekit/multiplayer"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Dash, Race, Track } from "../examples/multiplayer/multiplayer.ts"

type D = typeof Track.spec
type Gameplay = Pick<Session.Session<D>, "read" | "events" | "changes"> & {
  readonly player: Player.Player<D, Multiplayer.InvalidPacket, Multiplayer.Expired>
}
const practice = Session.start(Track, {})

it.effect("practice stays playable until a valid snapshot arrives and resumes fresh after disconnect", () =>
  Effect.gen(function*() {
    let current!: () => Gameplay | undefined
    let mounts = 0
    const view: Game.View<Gameplay> = read => Effect.sync(() => { current = read; mounts++ })
    const screen = yield* Game.viewport(view)
    const first = yield* screen.show(practice)
    const match = { match: "r1", players: Race.players }
    const server = yield* ServerHost.start(Race.definition, {}, match)
    const connect = Effect.gen(function*() {
      const [link, peer] = yield* Transport.pair()
      yield* peer.send("invalid snapshot")
      return link
    })
    const invalid = yield* Effect.flip(screen.show(ClientHost.join(Race.definition, {
      ...match, player: "mint", connect
    })))
    assert.equal(invalid._tag, "InvalidPacket")
    assert.equal(current(), first)
    const ready = yield* Deferred.make<void>()
    const accept = yield* Deferred.make<void>()
    const joining = yield* Effect.forkChild(screen.show(ClientHost.join(Race.definition, {
      ...match, player: "mint",
      connect: Effect.gen(function*() {
        const [link, peer] = yield* Transport.pair()
        yield* Effect.forkScoped((yield* server.claim({ player: "mint" })).serve(peer))
        yield* Deferred.succeed(ready, undefined)
        yield* Deferred.await(accept)
        return link
      })
    })))
    yield* Deferred.await(ready)
    const local = yield* current()!.player.send(new Dash())
    yield* TestClock.adjust(50)
    assert.ok((yield* local.awaitConfirmed).tick > 0)
    assert.ok((yield* current()!.read(s => s.model.coral)) > 0)
    const pending = yield* first.player.send(new Dash())
    yield* Deferred.succeed(accept, undefined)
    const online = yield* Fiber.join(joining)
    assert.equal(current(), online)
    assert.ok((yield* Effect.flip(pending.awaitConfirmed)) instanceof Session.Closed)
    const remote = yield* current()!.player.send(new Dash())
    yield* TestClock.adjust(150)
    assert.equal((yield* remote.awaitConfirmed).player.slot, 1)
    yield* server.stop
    assert.equal((yield* Effect.flip(online.awaitExit))._tag, "TransportFailure")
    const back = yield* screen.show(practice)
    assert.notEqual(back, first)
    assert.equal(yield* back.read(s => s.tick), 0)
    assert.equal(mounts, 1)
  }))

it.effect("two views can borrow a live session without acquiring its clock or stopping it", () =>
  Effect.gen(function*() {
    const live = yield* practice
    let left!: () => Gameplay | undefined
    let right!: () => Gameplay | undefined
    const view = (set: (current: () => Gameplay | undefined) => void): Game.View<Gameplay> =>
      read => Effect.sync(() => set(read))
    yield* Effect.scoped(Effect.gen(function*() {
      const a = yield* Game.viewport(view(read => { left = read }))
      const b = yield* Game.viewport(view(read => { right = read }))
      yield* a.show(Effect.succeed(live))
      yield* b.show(Effect.succeed(live))
      assert.equal(left(), right())
      yield* a.show(practice)
      assert.notEqual(left(), right())
      assert.equal(right(), live)
    }))
    assert.equal(left(), undefined)
    assert.equal(right(), undefined)
    yield* TestClock.adjust(50)
    assert.equal(yield* live.read(s => s.tick), 3)
  }))
