import assert from "node:assert/strict"
import { Effect } from "effect"
import { Multiplayer } from "arcadekit/multiplayer"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Rally, Serve } from "../examples/server/server.ts"

await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const host = yield* ServerHost.open(Rally, {}, { match: "bench", seed: 17 })
  const links = yield* Effect.forEach(Rally.players, player => Effect.gen(function*() {
    const [link, remote] = yield* Transport.pair()
    const member = yield* host.claim({ player })
    yield* Effect.forkScoped(member.serve(remote), { startImmediately: true })
    return { link, player }
  }))
  yield* host.advance
  const clients = yield* Effect.forEach(links, ({ player, link }) => Effect.gen(function*() {
    return { link, client: yield* Multiplayer.client(Rally, player, yield* link.receive) }
  }))

  const warmup = 100, ticks = 1000, samples: number[] = []
  for (let tick = 1; tick <= ticks + warmup; tick++) {
    const start = performance.now()
    for (const { client, link } of clients) {
      const aim = Math.sin(tick / (client.player.id === "blue" ? 20 : 12))
      if (tick % 60 === 1) yield* client.player.send(new Serve())
      const result = yield* client.step({ active: true, aim })
      yield* link.send(result.packet)
    }
    while ((yield* host.stats).peers.some(p => p.received < tick)) yield* Effect.yieldNow
    yield* host.advance
    for (const { client, link } of clients) yield* client.receive(yield* link.receive)
    if (tick > warmup) samples.push(performance.now() - start)
  }
  for (const { client } of clients) assert.equal(yield* client.checkpoint, yield* host.checkpoint)
  const stats = yield* host.stats
  assert.equal(stats.overflows, 0)
  assert.equal(stats.peers.length, 2)
  samples.sort((a, b) => a - b)
  console.log({
    transport: "in-memory", players: clients.length, ticks,
    medianMs: samples[499], p95Ms: samples[949], totalMs: samples.reduce((a, b) => a + b, 0)
  })
})).pipe(Effect.timeout("30 seconds")))
