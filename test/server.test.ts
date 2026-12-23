import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Input, Player, Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Boat, RaceLogic, Sail } from "../examples/harbor/index.ts"

/** One tick on each side: the client submits, the host confirms it, and the client reads the commit back. */
const race = <E, R>(client: SessionHost.Client<E, R>, server: SessionHost.Host<E, R>, ticks: number) =>
  Effect.gen(function*() {
    for (let at = 0; at < ticks; at++) {
      const before = server.session.confirmed.tick
      yield* client.tick()
      // The host confirms as soon as the frame arrives, which takes a turn of the transport.
      for (let tries = 0; tries < 100 && server.session.confirmed.tick === before; tries++) {
        yield* Effect.sleep("1 millis")
        yield* server.advance()
      }
      // A client holds a bounded prediction, so it takes each commit as it lands instead of running away.
      yield* client.settle
    }
    for (let tries = 0; tries < 100 && client.session.confirmed.tick < server.session.confirmed.tick; tries++) {
      yield* Effect.sleep("1 millis")
      yield* client.settle
    }
  })

it.live("serves a kernel session and joins a client that converges on the authority's commits", () =>
  Effect.gen(function*() {
    const plan = Session.online(RaceLogic, { room: "harbor", seats: 1, props: { laps: 1 } })
    const server = yield* SessionHost.host(plan, { match: "harbor", signature: "harbor/1", checkpointInterval: 5 })
    const [link, remote] = yield* Transport.pair()
    yield* server.serve("0", remote)
    const client = yield* SessionHost.join(RaceLogic, link, {
      match: "harbor", signature: "harbor/1", player: "0"
    })
    assert.equal(client.session.confirmed.tick, 0)
    assert.equal(client.session.program.name, "Race")

    yield* race(client, server, 20)
    assert.equal(server.session.confirmed.tick, 20)
    assert.equal(client.session.confirmed.tick, 20)
    assert.deepEqual(client.session.confirmed, server.session.confirmed)
    assert.equal(server.peers.length, 1)
    assert.ok(server.peers[0]!.received >= 20)

    // A press made on the client's session leaves with its next frame. The countdown holds back every control of
    // `Sail`, so the race has to be on for the boat to hear it.
    yield* race(client, server, 160)
    client.session.press("0", Sail.Boost)
    yield* race(client, server, 5)
    const sent = server.session.line.confirmedInputs.filter(input => input.frames["0"]?.actions[Sail.Boost.id])
    assert.equal(sent.length, 1)
    assert.equal(Session.at(client.session.confirmed).model(Boat, Player.Id.make("0"))?.boost, 40)
    assert.deepEqual(client.session.confirmed, server.session.confirmed)
  }))

it.live("a spectator receives commits and submits nothing", () =>
  Effect.gen(function*() {
    const plan = Session.online(RaceLogic, { room: "harbor", seats: 1, props: { laps: 1 } })
    const server = yield* SessionHost.host(plan, { match: "harbor", signature: "harbor/1" })
    const [link, remote] = yield* Transport.pair()
    yield* server.serve(null, remote)
    const watcher = yield* SessionHost.join(RaceLogic, link, {
      match: "harbor", signature: "harbor/1", player: null
    })
    // The authority plays the only seat itself, so nothing waits on the spectator.
    for (let at = 0; at < 5; at++) yield* server.advance({ "0": Input.neutral })
    for (let tries = 0; tries < 100 && watcher.session.confirmed.tick < 5; tries++) {
      yield* Effect.sleep("1 millis")
      yield* watcher.settle
    }
    assert.equal(watcher.session.confirmed.tick, 5)
    assert.deepEqual(watcher.session.confirmed, server.session.confirmed)
    assert.equal(server.peers[0]!.received, 0)
  }))
