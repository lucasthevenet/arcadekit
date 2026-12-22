import assert from "node:assert/strict"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { CourtLogic, Pad, room, Serve } from "../examples/server/server.ts"

const wire = { match: room, signature: "bench", maxPlayers: 2, dt: 1 / 30 }

await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const host = yield* SessionHost.host(Session.online(CourtLogic, { room, seats: 2 }), { ...wire, authority: "bench" })
  const clients = yield* Effect.forEach(["0", "1"], player =>
    Effect.gen(function*() {
      const [mine, theirs] = yield* Transport.pair()
      const seat = yield* host.admit({ player })
      yield* seat.serve(theirs)
      return yield* SessionHost.join(CourtLogic, mine, { ...wire, player })
    }))

  const warmup = 100, ticks = 1000, samples: number[] = []
  for (let tick = 1; tick <= ticks + warmup; tick++) {
    const start = performance.now()
    for (const client of clients) {
      const aim = Math.sin(tick / (client.player === "1" ? 20 : 12))
      if (tick % 60 === 1) client.session.post(client.player!, { to: "RallyBay", tag: "Serve", body: new Serve() })
      yield* client.tick({ actions: { [Pad.hold.id]: 1, [Pad.aim.id]: aim }, groups: [], messages: [] })
    }
    while (host.peers.some(peer => peer.received < tick)) yield* Effect.yieldNow
    yield* host.advance()
    for (const client of clients) yield* client.settle
    if (tick > warmup) samples.push(performance.now() - start)
  }
  // The last commit is still in flight over the pair, so let every client take what the host has already said.
  for (let i = 0; i < 100 && clients.some(peer => peer.session.confirmed.tick < host.session.confirmed.tick); i++) {
    yield* Effect.yieldNow
    for (const client of clients) yield* client.settle
  }
  for (const client of clients) assert.equal(client.session.checkpoint(), host.session.checkpoint())
  assert.equal(host.peers.length, 2)
  assert.deepEqual(host.session.confirmed.roster, ["0", "1"])
  samples.sort((a, b) => a - b)
  console.log({
    transport: "in-memory",
    players: clients.length,
    ticks,
    medianMs: samples[499],
    p95Ms: samples[949],
    totalMs: samples.reduce((a, b) => a + b, 0)
  })
})).pipe(Effect.timeout("30 seconds")))
