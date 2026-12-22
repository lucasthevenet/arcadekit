/** The profiler and the collision lines over real physics, and the traffic counters over a real link. */
import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Collisions, Profiler } from "arcadekit/inspector"
import { Physics3D } from "arcadekit/physics/3d"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { Replay } from "arcadekit/replay"
import { Transport } from "arcadekit/transport"
import { Couriers, CouriersLogic, Dispatch } from "../examples/couriers/couriers.ts"
import { dominoes, settings as settings3D } from "../examples/dominoes/dominoes.ts"
import { landing, settings } from "../examples/landing/landing.ts"
import { Drop, pegDrop, settings as settingsDrop } from "../examples/profiling/profiling.ts"

/** The world of a session with one node. */
const worldOf = (state: Session.Running["state"]) => state.nodes[0]!.world as never

it.live("Rapier 2D history exposes solver lines and contacts without changing future checkpoints", () =>
  Effect.gen(function*() {
    const { Landing, LandingLogic } = landing(yield* Rapier2D.make(settings))
    const session = Session.run(Session.local(LandingLogic))
    const profile = yield* Profiler.attach(session)
    yield* session.tick()
    const start = session.confirmed
    for (let i = 1; i < 42; i++) yield* session.tick()
    const before = session.checkpoint()
    // The ball starts above 5 and falls. The lines of an old commit still show it there.
    const lines = Collisions.lines(Landing, worldOf(start))[0]!
    assert.equal(lines.dimension, 2)
    assert.ok(lines.vertices.length > 0 && lines.vertices.length % 4 === 0)
    assert.ok(lines.vertices.some((value, i) => i % 2 === 1 && value > 5))
    const current = Collisions.lines(Landing, worldOf(session.confirmed))[0]!
    assert.ok(current.vertices.every((value, i) => i % 2 === 0 || value < 5))
    assert.equal(session.checkpoint(), before)
    const last = (yield* profile.snapshot).ticks.at(-1)!
    assert.equal(last.memory.bodies, 3)
    assert.ok(last.memory.physicsBytes > 0)
    assert.equal(last.memory.contacts, 1)
    yield* session.tick()
    const plain = Session.run(Session.local(LandingLogic))
    for (let i = 0; i < 43; i++) yield* plain.tick()
    assert.equal(session.checkpoint(), plain.checkpoint())
  }), 10_000)

it.live("Rapier 3D exposes line pairs from a live board without retaining a native world in the report", () =>
  Effect.gen(function*() {
    const { DominoRun, DominoRunLogic } = yield* Effect.provideService(
      dominoes, Physics3D.Engine, yield* Rapier3D.make(settings3D))
    const session = Session.run(Session.local(DominoRunLogic))
    const profile = yield* Profiler.attach(session)
    yield* session.tick()
    const lines = Collisions.lines(DominoRun, worldOf(session.confirmed))[0]!
    assert.equal(lines.dimension, 3)
    assert.ok(lines.vertices.length > 0 && lines.vertices.length % 6 === 0)
    const last = (yield* profile.snapshot).ticks[0]!
    assert.ok(last.memory.bodies > 50)
    assert.ok(last.nodes[0]!.systems.some(system => system.name === "Rapier3D"))
    assert.doesNotMatch(JSON.stringify(last), /vertices|world|links/)
  }), 10_000)

it.live("transport wrappers count successful UTF-8 packets and pressure without exposing payloads", () =>
  Effect.gen(function*() {
    const [one, two] = yield* Transport.pair()
    const traffic = Profiler.traffic()
    const link = traffic.wrap(one)
    const session = Session.run(Session.local(CouriersLogic, { props: { distance: 12 } }))
    const profile = yield* Profiler.attach(session, {
      network: () => ({ ...traffic.read(), rttMs: 23, token: "secret" }) as Profiler.Network
    })
    session.send("0", Couriers, new Dispatch({ parcel: "private address", speed: 1 }))
    yield* link.send("🟠")
    assert.equal(yield* two.receive, "🟠")
    yield* two.send("é")
    assert.equal(yield* link.receive, "é")
    const failure = new Transport.Failure({ reason: "backpressure" })
    const busy = traffic.wrap({ ...one, send: () => Effect.fail(failure) })
    assert.equal(yield* Effect.flip(busy.send("again")), failure)
    yield* session.tick()
    assert.deepEqual((yield* profile.snapshot).ticks[0]?.network, {
      sentPackets: 1, receivedPackets: 1, sentBytes: 4, receivedBytes: 2, backpressure: 1, rttMs: 23,
      lead: 0, rollbacks: 0
    })
    traffic.reset()
    const report = yield* profile.snapshot
    assert.equal(report.network?.sentBytes, 0)
    // A measured tick keeps the figures it was measured with.
    assert.equal(report.ticks[0]?.network?.sentBytes, 4)
    // A report is something a player can be asked to send, so it holds costs and never the game's own data.
    assert.doesNotMatch(JSON.stringify(report), /secret|🟠|again|private address/)
    yield* link.close
    assert.equal((yield* Effect.flip(two.receive)).reason, "closed")
  }), 10_000)

it.live("Peg Drop records an identical score and checkpoint through replay after a burst", () =>
  Effect.gen(function*() {
    const { PegDrop, PegDropLogic } = pegDrop(yield* Rapier2D.make(settingsDrop))
    const session = Session.run(Session.local(PegDropLogic), { record: true })
    const profile = yield* Profiler.attach(session, { maxTicks: 12 })
    session.send("0", PegDrop, new Drop({ x: 4, burst: true }))
    for (let i = 0; i < 165; i++) yield* session.tick()
    assert.equal((yield* profile.snapshot).ticks.length, 12)
    const end = yield* Replay.verify(PegDropLogic, session.recording()!)
    assert.ok((end.state.nodes[0]!.model as { readonly score: number }).score > 0)
    assert.equal(end.checkpoint, session.checkpoint())
  }), 10_000)
