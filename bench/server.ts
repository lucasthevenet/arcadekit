import assert from "node:assert/strict"
import { Effect } from "effect"
import { Transport } from "arcadekit/transport"
import { CourtGame, Pad, room } from "../packages/arcadekit/test/fixtures/server/server.ts"
import { joinHost, many, openHost } from "../packages/arcadekit/test/hosting.ts"

await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const host = yield* openHost(many(CourtGame, { room, seats: 2 }), { dt: 1 / 30 })
  const clients = yield* Effect.forEach(["0", "1"], player =>
    Effect.gen(function*() {
      const [mine, theirs] = yield* Transport.pair()
      yield* host.serve(player, theirs)
      return yield* joinHost(CourtGame, mine, { match: room })
    }))

  const warmup = 100, ticks = 1000, samples: number[] = []
  for (let tick = 1; tick <= ticks + warmup; tick++) {
    const start = performance.now()
    for (const client of clients) {
      const aim = Math.sin(tick / (client.player === "1" ? 20 : 12))
      if (tick % 60 === 1) client.session.press(client.player!, Pad.Serve)
      yield* client.tick({ actions: { [Pad.Hold.id]: { held: true, pressed: tick === 1 }, [Pad.Aim.id]: aim }, groups: [] })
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
