import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Simulation, Session, Scene, Tick } from "arcadekit"
import { Phase, System, World } from "arcadekit/ecs"
import { Collisions, Profiler } from "arcadekit/inspector"
import { Multiplayer } from "arcadekit/multiplayer"
import { Physics2D } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Physics3D } from "arcadekit/physics/3d"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { Replay } from "arcadekit/replay"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Couriers, Dispatch } from "../examples/couriers.ts"
import { dominoes, settings as settings3D } from "../examples/dominoes.ts"
import { landing, settings } from "../examples/landing.ts"
import { Race } from "../examples/multiplayer.ts"
import { Drop, pegDrop } from "../examples/profiling.ts"
import { Lobby, Pause, PauseRun } from "../examples/relay.ts"

it.live("a bounded, immutable window captures ordered spans without model, input or replay data", () =>
  Effect.gen(function*() {
    const game = Simulation.fromScene(Couriers)
    const session = yield* Session.open(game, {})
    const tape = yield* Replay.record(session)
    let clock = 0
    const profile = yield* Profiler.attach(session, { maxTicks: 2, now: () => clock += 4, heapUsed: () => 321 })
    yield* session.send(new Dispatch({ parcel: "private address", speed: 1 }))
    for (let i = 0; i < 3; i++) yield* session.step()
    const report = yield* profile.snapshot
    assert.deepEqual(report.ticks.map(t => t.tick), [2, 3])
    assert.deepEqual(report.summary, {
      budgetMs: 1000 / 60, meanMs: 20, p95Ms: 20, peakMs: 20, overBudget: 2, dropped: 0, sampleErrors: 0
    })
    const last = report.ticks[1]!
    assert.deepEqual(last.scenes, [{ scene: "Couriers", instance: 0, ms: 20, systems: [
      { name: "Drift", phase: "motion", offsetMs: 4, ms: 4 },
      { name: "Delivery", phase: "contacts", offsetMs: 12, ms: 4 }
    ] }])
    assert.equal(last.memory.heapUsed, 321)
    assert.equal(last.memory.entities, 1)
    assert.ok(last.memory.columnBytes > 0)
    assert.ok(Object.isFrozen(last.scenes[0]!.systems[0]))
    assert.doesNotMatch(JSON.stringify(report), /private address|checkpoint|parcel|randomState/)
    yield* profile.clear
    assert.deepEqual((yield* profile.snapshot).ticks, [])
    yield* session.step()
    assert.deepEqual(report.ticks.map(t => t.tick), [2, 3])
    assert.equal((yield* Replay.verify(game, yield* tape.stop)).checkpoint, yield* session.checkpoint)
  }), 10000)

it.live("skipped systems take no samples, failed transactions never publish", () =>
  Effect.gen(function*() {
    const world = World.define({ components: [], systems: [
      System.define("Slow", { phase: Phase.gameplay, every: 2 }).make(() => {}),
      System.define("Disabled", { phase: Phase.cleanup, when: () => false }).make(() => {})
    ] })
    const scene = Scene.define({ name: "Schedule", clock: Tick.fixed(60), model: Schema.Int, world }).logic({
      init: () => 0, step: $ => {
        if ($.tick === 3) throw new Error("step failed")
        return $.tick
      }
    })
    const session = yield* Session.open(Simulation.fromScene(scene), {})
    let reads = 0
    const profile = yield* Profiler.attach(session, { now: () => ++reads })
    yield* session.step()
    yield* session.step()
    assert.equal(reads, 6)
    assert.equal((yield* Effect.flip(session.step()))._tag, "TickFailed")
    const report = yield* profile.snapshot
    assert.deepEqual(report.ticks.map(t => t.scenes.flatMap(s => s.systems.map(system => system.name))), [[], ["Slow"]])
    assert.equal(report.summary.meanMs, 2)
    assert.equal(report.summary.p95Ms, 3)
  }), 10000)

it.live("profile ownership, sampler failures, stop and scope exit are isolated per session", () =>
  Effect.gen(function*() {
    const session = yield* Session.open(Simulation.fromScene(Couriers), {})
    assert.ok((yield* Effect.flip(Profiler.attach(session, { maxTicks: 0 }))).cause instanceof RangeError)
    const broken = () => { throw new Error("missing platform metric") }
    yield* Effect.scoped(Effect.gen(function*() {
      const first = yield* Profiler.attach(session, { now: broken, network: broken, heapUsed: () => NaN })
      assert.ok((yield* Effect.flip(Profiler.attach(session))) instanceof Profiler.Unavailable)
      yield* session.step()
      const report = yield* first.snapshot
      assert.ok(report.summary.sampleErrors > 0)
      assert.equal(report.ticks[0]!.memory.heapUsed, undefined)
      assert.equal(report.ticks[0]!.ms, 0)
    }))
    let reads = 0
    const profile = yield* Profiler.attach(session, { now: () => ++reads })
    yield* session.step()
    yield* profile.stop
    yield* profile.stop
    yield* session.step()
    assert.equal(reads, 6)
    assert.deepEqual((yield* profile.snapshot).ticks, [])
  }), 10000)

it.live("stacked scenes keep distinct instance spans, including the transition tick", () =>
  Effect.gen(function*() {
    const Relay = Scene.define({
      name: "WindRelay", actions: [PauseRun], model: Schema.Boolean,
      children: ({ model }) => ({
        lobby: Scene.child(Lobby, { props: {} }),
        menu: model && Scene.child(Pause, { props: {} })
      })
    }).logic({ init: () => false, update: { PauseRun: $ => $.set(true) } })
    const match = yield* Session.open(Relay, {})
    let now = 0
    const profile = yield* Profiler.attach(match, { now: () => ++now })
    yield* match.send(Relay, new PauseRun())
    yield* match.step()
    yield* match.step()
    const { ticks } = yield* profile.snapshot
    assert.deepEqual(ticks.map(t => [t.ms, t.scenes.map(s => [s.scene, s.instance])]), [
      [2, [["Lobby", 2], ["WindRelay", 1]]], [3, [["Lobby", 2], ["Pause", 3], ["WindRelay", 1]]]
    ])
  }), 10000)

it.live("Rapier 2D history exposes solver lines and contacts without changing future checkpoints", () =>
  Effect.gen(function*() {
    const { scene } = yield* Effect.provideService(landing, Physics2D.Engine, yield* Rapier2D.make(settings))
    const game = Simulation.fromScene(scene)
    const session = yield* Session.open(game, {})
    const profile = yield* Profiler.attach(session)
    const start = (yield* session.step()).state
    for (let i = 1; i < 42; i++) yield* session.step()
    const before = yield* session.checkpoint
    const lines = Collisions.lines(scene, start)[0]!
    assert.equal(lines.dimension, 2)
    assert.ok(lines.vertices.length > 0 && lines.vertices.length % 4 === 0)
    assert.ok(lines.vertices.some((value, i) => i % 2 === 1 && value > 5))
    const current = Collisions.lines(scene, yield* session.read(s => s))[0]!
    assert.ok(current.vertices.every((value, i) => i % 2 === 0 || value < 5))
    assert.equal(yield* session.checkpoint, before)
    const last = (yield* profile.snapshot).ticks.at(-1)!
    assert.equal(last.memory.bodies, 3)
    assert.ok(last.memory.physicsBytes > 0)
    assert.equal(last.memory.contacts, 1)
    yield* session.step()
    const plain = yield* Session.open(game, {})
    for (let i = 0; i < 43; i++) yield* plain.step()
    assert.equal(yield* session.checkpoint, yield* plain.checkpoint)
  }), 10000)

it.live("Rapier 3D exposes line pairs from a live board without retaining a native world in the report", () =>
  Effect.gen(function*() {
    const { scene } = yield* Effect.provideService(dominoes, Physics3D.Engine, yield* Rapier3D.make(settings3D))
    const session = yield* Session.open(Simulation.fromScene(scene), {})
    const profile = yield* Profiler.attach(session)
    const { state } = yield* session.step()
    const lines = Collisions.lines(scene, state)[0]!
    assert.equal(lines.dimension, 3)
    assert.ok(lines.vertices.length > 0 && lines.vertices.length % 6 === 0)
    const last = (yield* profile.snapshot).ticks[0]!
    assert.ok(last.memory.bodies > 50)
    assert.ok(last.scenes[0]!.systems.some(s => s.name === "Rapier3D"))
    assert.doesNotMatch(JSON.stringify(last), /vertices|world|links/)
  }), 10000)

it.live("transport wrappers count successful UTF-8 packets and pressure without exposing payloads", () =>
  Effect.gen(function*() {
    const [one, two] = yield* Transport.pair()
    const traffic = Profiler.traffic()
    const link = traffic.wrap(one)
    const session = yield* Session.open(Simulation.fromScene(Couriers), {})
    const profile = yield* Profiler.attach(session, { network: () => ({ ...traffic.read(), rttMs: 23, token: "secret" }) })
    yield* link.send("🟠")
    assert.equal(yield* two.receive, "🟠")
    yield* two.send("é")
    assert.equal(yield* link.receive, "é")
    const failure = new Transport.Failure({ reason: "backpressure" })
    const busy = traffic.wrap({ ...one, send: () => Effect.fail(failure) })
    assert.equal(yield* Effect.flip(busy.send("again")), failure)
    yield* session.step()
    traffic.reset()
    const report = yield* profile.snapshot
    assert.deepEqual(report.ticks[0]?.network, {
      sentPackets: 1, receivedPackets: 1, sentBytes: 4, receivedBytes: 2, backpressure: 1, rttMs: 23
    })
    assert.equal(report.network?.sentBytes, 0)
    assert.doesNotMatch(JSON.stringify(report), /secret|🟠|again/)
    yield* link.close
    assert.equal((yield* Effect.flip(two.receive)).reason, "closed")
  }), 10000)

it.live("server counters follow real wire traffic and only the corrected prediction is retained", () =>
  Effect.gen(function*() {
    const server = yield* ServerHost.open(Race, {}, { match: "cup", seed: 99, confirmationDelay: 1 })
    let now = 0
    const profile = yield* Profiler.attach(server, { now: () => ++now })
    const [link, remote] = yield* Transport.pair()
    yield* Effect.forkScoped(server.serve("coral", remote))
    const initial = yield* link.receive
    const client = yield* Multiplayer.client(Race, "coral", initial)
    yield* server.advance
    assert.deepEqual((yield* profile.snapshot).ticks, [])
    const { packet } = yield* client.step({ move: 1 })
    yield* link.send(packet)
    while (!(yield* server.stats).peers[0]?.received) yield* Effect.yieldNow
    yield* server.advance
    const final = yield* link.receive
    yield* client.receive(final)
    const report = yield* profile.snapshot
    assert.deepEqual(report.ticks.map(t => [t.tick, t.ms]), [[1, 1]])
    assert.equal(report.network?.rollbacks, 1)
    assert.equal(report.network?.lead, 1)
    assert.equal(report.network?.receivedBytes, Buffer.byteLength(packet))
    assert.equal(report.network?.sentBytes, Buffer.byteLength(initial + final))
    assert.equal(report.network?.sentPackets, 2)
    assert.equal(report.network?.connections, 1)
    assert.equal(report.network?.queued, 0)
    assert.equal(yield* client.checkpoint, yield* server.checkpoint)
  }), 10000)

it.live("predictions from before attachment and clear do not skew timing percentiles", () =>
  Effect.gen(function*() {
    const host = yield* Multiplayer.host(Race, {}, { match: "cup", seed: 42 })
    yield* host.step()
    let now = 0
    const profile = yield* Profiler.attach(host, { now: () => ++now })
    yield* host.confirm()
    assert.equal((yield* profile.snapshot).ticks[0]!.ms, null)
    yield* host.step()
    yield* profile.clear
    yield* host.confirm()
    yield* host.step()
    yield* host.confirm()
    const { ticks, summary } = yield* profile.snapshot
    assert.deepEqual(ticks.map(t => t.ms), [null, 1])
    assert.equal(summary.meanMs, 1)
  }), 10000)

it.live("Peg Drop records an identical score and checkpoint through replay after a burst", () =>
  Effect.gen(function*() {
    const scene = yield* pegDrop
    const game = Simulation.fromScene(scene)
    const session = yield* Session.open(game, {})
    const profile = yield* Profiler.attach(session, { maxTicks: 12 })
    const tape = yield* Replay.record(session)
    yield* session.send(new Drop({ x: 4, burst: true }))
    for (let i = 0; i < 165; i++) yield* session.step()
    assert.equal((yield* profile.snapshot).ticks.length, 12)
    const end = yield* Replay.verify(game, yield* tape.stop)
    assert.ok(end.state.model.score > 0)
    assert.equal(end.checkpoint, yield* session.checkpoint)
  }), 10000)
