import assert from "node:assert/strict"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { CurrentLogic, Pad, project, room, signature } from "../test/fixtures/worker/worker.ts"

const wire = { match: room, signature, maxPlayers: 1, dt: 1 / 30 }

await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const { port1, port2 } = new MessageChannel()
  yield* Effect.addFinalizer(() => Effect.sync(() => {
    port1.close()
    port2.close()
  }))
  const inside = yield* Transport.port(port1)
  const outside = yield* Transport.port(port2)
  const host = yield* SessionHost.host(Session.online(CurrentLogic, { room, seats: 1 }), {
    ...wire, authority: "bench"
  })
  const seat = yield* host.admit({ player: "0" })
  yield* seat.serve(inside)
  const client = yield* SessionHost.join(CurrentLogic, outside, { ...wire, player: "0" })

  const frames = 1000, samples: number[] = []
  for (let tick = 1; tick <= frames; tick++) {
    const start = performance.now()
    yield* client.tick({ actions: { [Pad.Dive.id]: Math.sin(tick / 30) }, groups: [], messages: [] })
    while (host.peers.some(peer => peer.received < tick)) yield* Effect.yieldNow
    yield* host.advance()
    yield* client.settle
    samples.push(performance.now() - start)
  }
  for (let i = 0; i < 100 && client.session.confirmed.tick < host.session.confirmed.tick; i++) {
    yield* Effect.yieldNow
    yield* client.settle
  }
  assert.equal(host.session.confirmed.tick, frames)
  assert.equal(client.session.checkpoint(), host.session.checkpoint())
  const head = host.session.confirmed.nodes.find(node => node.path === "LittleCurrent")!.model
  samples.sort((a, b) => a - b)
  console.log({
    transport: "MessagePort",
    frames,
    bytesPerDraw: project(head as never).byteLength,
    medianMs: samples[499],
    p95Ms: samples[949],
    totalMs: samples.reduce((a, b) => a + b, 0)
  })
})).pipe(Effect.timeout("30 seconds")))
