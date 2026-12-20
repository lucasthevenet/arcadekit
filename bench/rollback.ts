import assert from "node:assert/strict"
import { Effect, Exit, Scope } from "effect"
import { Profiler } from "arcadekit/inspector"
import { Multiplayer } from "arcadekit/multiplayer"
import { Replay } from "arcadekit/replay"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Arena, online, Sprint } from "../examples/players/arena.ts"

// Run the production authority, transport queues and every peer in one process.
// Packet delays are counted in simulation steps, independent of workstation speed.
const ticks = 180, warmup = 20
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

function run(size: number, stress: boolean) {
  return Effect.scoped(Effect.gen(function*() {
    const delay = stress ? 2 : 0
    const game = Multiplayer.bind(online, Array.from({ length: size }, (_, i) => String(i)))
    const host = yield* ServerHost.open(game, { length: 32 }, {
      match: "relay", seed: 17, confirmationDelay: delay
    })
    const traffic = Profiler.traffic()
    const profile = yield* Profiler.attach(host, { maxTicks: ticks })
    function connect(player: string) {
      return Effect.gen(function*() {
        const scope = yield* Effect.acquireRelease(Scope.make(), s => Scope.close(s, Exit.void))
        const member = yield* host.claim({ player }).pipe(Scope.provide(scope))
        const [wire, remote] = yield* Transport.pair().pipe(Scope.provide(scope))
        yield* Effect.forkScoped(member.serve(traffic.wrap(wire)), { startImmediately: true })
        return { scope, player, remote }
      })
    }
    type Link = Effect.Success<ReturnType<typeof connect>>
    function join(link: Link) {
      return Effect.gen(function*() {
        const client = yield* Multiplayer.client(game, link.player, yield* link.remote.receive).pipe(Scope.provide(link.scope))
        return { ...link, client, received: 0, unread: 0, pending: [] as { due: number; packet: string }[] }
      })
    }
    const links = yield* Effect.forEach(game.players, connect)
    for (let i = 0; i <= delay; i++) yield* host.advance
    const peers = yield* Effect.forEach(links, join)
    const authority: number[] = []
    let predictionMs = 0, receiveMs = 0
    let maxObservedDepth = 0
    let joining: Link | undefined, activeTicks = 0
    let previous = 0
    let baseline = 0
    let recording: Replay.Recorder | undefined
    for (let i = -warmup; i < ticks; i++) {
      if (i === 0) {
        traffic.reset()
        previous = yield* host.read(s => s.rollbacks)
        // The bounded profiler retains the last 180 ticks. Clearing now would lose in-flight predictions.
        baseline = heap()
        recording = yield* Replay.record(host, { maxTicks: ticks })
      }
      // Close one admission, allow the vacancy to confirm and attach a fresh member.
      if (stress && i === 60) yield* Scope.close(peers.pop()!.scope, Exit.void)
      if (stress && i === 68) joining = yield* connect(String(size - 1))
      const predict = performance.now()
      const through = yield* host.read(s => s.predicted.tick + 1)
      for (const peer of peers) {
        const slot = Number(peer.player)
        const predicted = yield* peer.client.read(s => s.predicted.tick)
        for (let tick = predicted + 1; tick <= through; tick++) {
          if (tick % 30 === 0) for (let n = 0; n < 3; n++) yield* peer.client.player.send(new Sprint())
          const step = yield* peer.client.step({ move: Math.cos((tick + slot) / 10) })
          const lag = stress && (tick + slot) % 23 === 0 ? 1 + tick % 2 : 0
          peer.pending.push({ due: i + lag, packet: step.packet })
        }
      }

      const begin = performance.now()
      for (const peer of peers) {
        for (const input of peer.pending) if (input.due <= i) {
          yield* peer.remote.send(input.packet)
          peer.received++
        }
        peer.pending = peer.pending.filter(p => p.due > i)
      }
      const received = peers.reduce((n, p) => n + p.received, 0)
      while ((yield* host.stats).peers.reduce((n, p) => n + p.received, 0) < received) yield* Effect.yieldNow
      yield* host.advance
      if (i >= 0) {
        authority.push(performance.now() - begin)
        predictionMs += begin - predict
        activeTicks += peers.length
        const last = yield* host.read(s => s.lastRollback)
        if (last?.through === through - 1) maxObservedDepth = Math.max(maxObservedDepth, last.through - last.from + 1)
      }
      const receive = performance.now()
      for (const peer of peers) {
        peer.unread++
        if (stress && peer.player === "0" && (i + warmup) % 4 !== 3 && i !== ticks - 1) continue
        while (peer.unread) {
          yield* peer.client.receive(yield* peer.remote.receive)
          peer.unread--
        }
      }
      if (i >= 0) receiveMs += performance.now() - receive
      if (joining && i === 68 + delay) {
        peers.push(yield* join(joining))
        joining = undefined
      }
    }

    const used = heap() - baseline
    const { sentBytes, receivedBytes } = traffic.read()
    const rollbacks = (yield* host.read(s => s.rollbacks)) - previous
    const simulation = (yield* profile.snapshot).ticks.flatMap(t => t.ms === null ? [] : [t.ms])
    if (stress) assert.ok(rollbacks > 0 && maxObservedDepth === delay)
    const checkpoint = yield* host.checkpoint
    assert.equal((yield* host.stats).overflows, 0)
    assert.equal(peers.length, size)
    for (const peer of peers) assert.equal(yield* peer.client.checkpoint, checkpoint)
    const tape = yield* recording!.stop
    const start = performance.now()
    const end = yield* Replay.verify(Arena, tape)
    const replayMs = performance.now() - start
    assert.equal(end.checkpoint, checkpoint)
    assert.equal(tape.ticks.length, ticks)
    console.log(JSON.stringify({
      players: size, hz: Arena.spec.clock.hz, ticks, simulationMs: percentiles(simulation),
      authorityMs: percentiles(authority),
      authorityOverBudget: authority.filter(ms => ms > 1000 / Arena.spec.clock.hz).length,
      phaseTotalsMs: {
        clientPrediction: round(predictionMs), authority: round(authority.reduce((a, b) => a + b, 0)),
        clientReceive: round(receiveMs)
      },
      bytesPerActiveClientTick: round((sentBytes + receivedBytes) / activeTicks),
      rollbacks, rollbacksPerTick: round(rollbacks / ticks), maxObservedDepth,
      replayMs: round(replayMs), retainedHeapDeltaMiB: round(used / 2 ** 20), forcedGc: !!global.gc
    }))
  })).pipe(Effect.timeout("3 minutes"))
}

await Effect.runPromise(run(2, false))
await Effect.runPromise(run(64, true))
