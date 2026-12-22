import assert from "node:assert/strict"
import { Effect, Exit, Scope } from "effect"
import { Profiler } from "arcadekit/inspector"
import { Replay } from "arcadekit/replay"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { ArenaLogic, Pad, Runner, Sprint } from "../examples/players/arena.ts"

// Run the authority, the transport queues and every peer in one process.
// Packet delays are counted in simulation steps, independent of workstation speed.
const ticks = 180, warmup = 20, hz = 30
const room = "relay", signature = "relay/1"
const round = (n: number) => Math.round(n * 1000) / 1000
function percentiles(samples: number[]) {
  assert.equal(samples.length, ticks)
  samples.sort((a, b) => a - b)
  return { p95: round(samples[Math.ceil(0.95 * ticks) - 1]!), p99: round(samples[Math.ceil(0.99 * ticks) - 1]!) }
}
function heap() {
  global.gc?.()
  return process.memoryUsage().heapUsed
}

/** A packet this peer has sent that the room has not been given yet, so a late frame arrives after its tick. */
interface Held {
  readonly due: number
  readonly packet: string
}

/**
 * The peer's own end of the link, with its sends held back. The bench releases them by simulation step, which is how
 * a frame reaches the authority after the tick it belongs to and makes it roll back.
 */
const holding = (link: Transport.Connection, held: Held[], now: () => number, lag: () => number): Transport.Connection =>
  Object.freeze({
    receive: link.receive,
    send: (packet: string) => Effect.sync(() => void held.push({ due: now() + lag(), packet })),
    close: link.close
  })

function run(size: number, stress: boolean) {
  return Effect.scoped(Effect.gen(function*() {
    const delay = stress ? 2 : 0
    let step = -warmup
    const traffic = Profiler.traffic()
    const host = yield* SessionHost.host(
      Session.online(ArenaLogic, { room, seats: size, props: { length: 32 } }),
      {
        match: room, signature, authority: "relay", dt: 1 / hz, record: true,
        ...(delay > 0 && { confirmationDelay: delay })
      }
    )
    function connect(player: string) {
      return Effect.gen(function*() {
        const scope = yield* Effect.acquireRelease(Scope.make(), closing => Scope.close(closing, Exit.void))
        const seat = yield* host.admit({ player }).pipe(Scope.provide(scope))
        const [wire, remote] = yield* Transport.pair({ capacity: 256 }).pipe(Scope.provide(scope))
        yield* seat.serve(traffic.wrap(wire)).pipe(Scope.provide(scope))
        const held: Held[] = []
        // One peer in six sends late, and under stress every peer does now and then.
        const lag = () => stress && (step + Number(player)) % 23 === 0 ? 1 + Math.abs(step) % 2 : 0
        const client = yield* SessionHost.join(ArenaLogic, holding(remote, held, () => step, lag), {
          match: room, signature, player, maxPlayers: size, dt: 1 / hz
        }).pipe(Scope.provide(scope))
        return { scope, player, wire: remote, client, held, unread: 0 }
      })
    }
    type Peer = Effect.Success<ReturnType<typeof connect>>
    const peers: Peer[] = []
    for (const slot of Array.from({ length: size }, (_, at) => String(at))) peers.push(yield* connect(slot))

    const authority: number[] = []
    let predictionMs = 0, receiveMs = 0, activeTicks = 0
    let previous = 0, baseline = 0
    for (; step < ticks; step++) {
      if (step === 0) {
        traffic.reset()
        previous = host.session.progress().rollbacks
        baseline = heap()
      }
      const predict = performance.now()
      for (const peer of peers) {
        const slot = Number(peer.player)
        if ((step + warmup) % 30 === 0) {
          for (let n = 0; n < 3; n++) peer.client.session.send(peer.player, Runner.name, new Sprint(), peer.player)
        }
        yield* peer.client.tick({
          actions: { [Pad.move.id]: Math.cos((step + warmup + slot) / 10) }, groups: [], messages: []
        })
      }
      const begin = performance.now()
      // Release every packet whose delay has run out, then wait until the room has read them all.
      let released = 0
      for (const peer of peers) {
        for (const packet of peer.held.filter(one => one.due <= step)) yield* peer.wire.send(packet.packet)
        released += peer.held.filter(one => one.due <= step).length
        peer.held.splice(0, peer.held.length, ...peer.held.filter(one => one.due > step))
      }
      const read = host.peers.reduce((n, peer) => n + peer.received, 0) + released
      while (host.peers.reduce((n, peer) => n + peer.received, 0) < read) yield* Effect.yieldNow
      yield* Effect.orDie(host.advance())
      if (step >= 0) {
        authority.push(performance.now() - begin)
        predictionMs += begin - predict
        activeTicks += peers.length
      }
      const receive = performance.now()
      // One peer reads only every fourth tick under stress, which is what makes it predict far ahead and correct.
      for (const peer of peers) {
        if (stress && peer.player === "0" && (step + warmup) % 4 !== 3 && step !== ticks - 1) continue
        yield* Effect.orDie(peer.client.settle)
      }
      if (step >= 0) receiveMs += performance.now() - receive
    }

    const used = heap() - baseline
    const { sentBytes, receivedBytes } = traffic.read()
    const rollbacks = host.session.progress().rollbacks - previous
    const mispredicted = peers.reduce((n, peer) => n + peer.client.session.progress().mispredicted, 0)
    if (stress) assert.ok(rollbacks > 0, "a late frame makes the authority run a tick again")
    // Everything the room has said reaches every peer before the checkpoints are compared.
    for (let i = 0; i < 200 && peers.some(p => p.client.session.confirmed.tick < host.session.confirmed.tick); i++) {
      yield* Effect.yieldNow
      for (const peer of peers) yield* Effect.orDie(peer.client.settle)
    }
    const checkpoint = host.session.checkpoint()
    assert.equal(peers.length, size)
    for (const peer of peers) assert.equal(peer.client.session.checkpoint(), checkpoint)
    const tape = host.session.recording()!
    const start = performance.now()
    const end = yield* Replay.run(ArenaLogic, tape)
    const replayMs = performance.now() - start
    assert.deepEqual(end.diverged, [])
    assert.equal(end.checkpoint, checkpoint)
    console.log(JSON.stringify({
      players: size, hz, ticks, authorityMs: percentiles(authority),
      authorityOverBudget: authority.filter(ms => ms > 1000 / hz).length,
      phaseTotalsMs: {
        clientPrediction: round(predictionMs), authority: round(authority.reduce((a, b) => a + b, 0)),
        clientReceive: round(receiveMs)
      },
      bytesPerActiveClientTick: round((sentBytes + receivedBytes) / activeTicks),
      rollbacks, rollbacksPerTick: round(rollbacks / ticks), mispredicted,
      replayMs: round(replayMs), retainedHeapDeltaMiB: round(used / 2 ** 20), forcedGc: !!global.gc
    }))
  })).pipe(Effect.timeout("3 minutes"))
}

await Effect.runPromise(run(2, false))
await Effect.runPromise(run(64, true))
