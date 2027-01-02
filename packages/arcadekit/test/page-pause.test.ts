/**
 * A pause of a match that several machines share. The host names a tick, everybody runs on to it and waits there, and
 * nobody can hold the match longer than the time they were given.
 *
 * Every test moves the clocks and the links by hand. A beat is one tick of every clock: the clients, the host, and then
 * the links, which take `latency` beats to deliver a packet.
 */
import { describe, expect, it } from "@effect/vitest"
import { Cause, Clock, Deferred, Effect, Exit, Layer, Schema, Scope } from "effect"
import { Input, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Replay } from "arcadekit/replay"
import { Replica } from "arcadekit/replication"
import { Story, TestNetwork } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { changes, pressing } from "./page-room.ts"
import { present } from "../src/internal/kernel/players.js"
import { type Client, type Hosted, joinHost, many, openHost } from "./hosting.ts"

const Pad = Input.actions("Pause", {
  Move: Input.axis(), Dash: Input.button()
})
const PadKeys = Input.bind(Pad, { Move: [Input.keys("KeyA", "KeyD")], Dash: [Input.key("Space")] })

/** A dash moves the car once, and then has to cool down for sixty ticks. */
class Car extends Node.Service<Car>()("Car", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    const x = yield* Node.state(0), dashes = yield* Node.state(0)
    const cooling = yield* Node.timer("1 second")
    yield* Node.connect(Player.of(player).pressed(Pad.Dash), Effect.fnUntraced(function*() {
      if ((yield* cooling.left) > 0) return
      yield* dashes.update(n => n + 1)
      yield* cooling.start()
    }))
    yield* Node.process(Effect.gen(function*() {
      const { Move } = yield* Player.of(player).read(Pad)
      yield* x.update(x => x + Move)
    }))
    return { player, seen: Effect.all({ x: x.get, dashes: dashes.get, cooling: cooling.left }) }
  })
}) {}
/** A timer that ends at tick 100. It remembers what the clock of the match said then. */
class Fuse extends Node.Service<Fuse>()("Fuse", {
  make: Effect.fnUntraced(function*() {
    const burnt = yield* Node.state(0)
    yield* Node.after(`${100 / 60} seconds`, Effect.flatMap(Clock.currentTimeMillis, burnt.set))
    return { burnt: burnt.get }
  })
}) {}
/** A system that moves one body a unit every tick. */
const Place = Component.struct("Place", { x: Field.f32() })
const Drift = System.define("Drift", { phase: Phase.motion, query: Query.make({ write: { at: Place } }) })
  .make(({ rows }) => { rows.forEach(({ at }) => { at.x += 1 }) })
const Sea = World.define({ components: [Place], systems: [Drift] })
class Track extends Node.Service<Track>()("Track", {
  make: Effect.fnUntraced(function*() {
    const cars = yield* Node.group("Cars", Car)
    yield* Node.connect(Player.joined, ({ id: player }) => cars.spawn({ player }))
    yield* Node.connect(Player.left, ({ id: player }) => cars.free(car => car.player === player))
    const { burnt } = yield* Fuse.add("Fuse")
    const sea = yield* World.add("Sea", Sea, sea => void sea.spawn(Prefab.make("Buoy", { at: Place }), { at: { x: 0 } }))
    const buoys = Query.make({ read: { at: Place } })
    return {
      cars: Effect.flatMap(cars.all, Effect.forEach(car => Effect.map(car.seen, seen => ({ player: car.player, ...seen })))),
      burnt, drift: Effect.map(sea.view, sea => sea.rows(buoys)[0]!.at.x)
    }
  })
}) {}
const TrackGame = Node.simulation(Track, { input: [Pad] })

/** What a replicated peer is told: how often each car dashed, and where its own one is. */
class Spot extends Node.Contract<Spot>()("Spot", { dashes: Schema.Int, x: Schema.NullOr(Schema.Finite) }) {}
const Board = Replica.define({ name: "Board", version: 1, input: Pad, nodes: [Spot] })
const board = Board.project(TrackGame, [
  Replica.implement(Spot, Car, ({ player, seen }, viewer) =>
    Effect.map(seen, ({ x, dashes }) => ({ dashes, x: viewer.is(player) ? x : null })))
])

const go: Input.Frame = { actions: { [Pad.Move.id]: 1 }, groups: [] }
const dash: Input.Frame = { ...go, actions: { ...go.actions, ...pressing(Pad.Dash).actions } }

const playing = many(TrackGame, { room: "track", seats: 2 })
type Host = Effect.Success<ReturnType<typeof hosting>>
type Mine = Host extends Hosted<never, never, infer S> ? Client<never, never, S> : never
type Running = Host["session"]

const track = (session: Running) => session.confirmed.game
const car = (session: Running, player: string) =>
  track(session).read(track => track.cars).find(car => car.player === player)
const fuse = (session: Running) => track(session).read(track => track.burnt)
const drift = (session: Running) => track(session).read(track => track.drift)
/** Where a machine stands: what it has confirmed and what it has predicted. */
const ticks = ({ session }: { readonly session: Running }): readonly [confirmed: number, predicted: number] => {
  const { confirmed, predicted } = session.progress()
  return [confirmed, predicted]
}

interface Machine {
  readonly client: Mine
  readonly link: TestNetwork.Link
}

/** Let every reader and every writer take what is there. */
const settle = Effect.gen(function*() { for (let i = 0; i < 5; i++) yield* Effect.yieldNow })

interface Settings {
  readonly pause?: { readonly seconds: number } | false
  readonly maxPlayers?: number
  readonly shows?: typeof board
}

const hosting = ({ pause = { seconds: 30 }, ...options }: Settings = {}, plan = playing) =>
  openHost(plan, { record: true, ...options, ...(pause && { pause }) })

/** A match that a server hosts, and the clocks and links around it. */
const hosted = (settings: Settings = {}, seats = 2) =>
  Effect.gen(function*() {
    const host = yield* hosting(settings, many(TrackGame, { room: "track", seats }))
    const links: TestNetwork.Link[] = []
    const machines: Machine[] = []
    /** Open a link for whoever has this key, or for a spectator. */
    const connect = (player: string | null, latency = 1) => Effect.gen(function*() {
      const link = yield* TestNetwork.pair({ latency, capacity: 256 })
      yield* host.serve(player, link.server)
      links.push(link)
      return link
    })
    const join = (player: string | null, latency = 1) => Effect.gen(function*() {
      const link = yield* connect(player, latency)
      link.advance(latency)
      const client = yield* joinHost(TrackGame, link.client, { match: "track", record: true })
      const machine: Machine = { client, link }
      machines.push(machine)
      return machine
    })
    /**
     * Beats of every clock. A page without a frame has stopped for a moment, and the host is given `own` for the
     * members it plays itself.
     */
    const beat = (
      times = 1, frame: (player: string | null) => Input.Frame | undefined = () => go,
      own?: Readonly<Record<string, Input.Frame>>
    ) => Effect.gen(function*() {
      for (let i = 0; i < times; i++) {
        for (const { client, link } of machines) {
          const now = frame(client.player)
          if (now !== undefined && !link.closed) yield* Effect.orDie(client.advance(now))
        }
        yield* settle
        yield* Effect.orDie(host.advance(own))
        yield* settle
        for (const link of links) link.advance()
        yield* settle
      }
    })
    /** Beat until the match stands still, and answer with the tick it stands on. */
    const stopped = Effect.gen(function*() {
      for (let i = 0; i < 40; i++) {
        const [, before] = ticks(host)
        yield* beat()
        if (host.paused !== undefined && ticks(host)[1] === before) return before
      }
      throw new Error("The match goes on")
    })
    /** Count beats: those in which a pause held, and those in which the host ran no tick. */
    const count = (times: number, each: (at: number) => void = () => {}) => Effect.gen(function*() {
      let held = 0, still = 0
      for (let i = 0; i < times; i++) {
        each(i)
        const [, before] = ticks(host)
        yield* beat()
        if (host.paused !== undefined) held++
        if (ticks(host)[1] === before) still++
      }
      return { held, still }
    })
    return { host, connect, join, beat, stopped, count }
  })

describe("a pause that a member asks for", () => {
  it.effect("stops every machine on one tick with one commit, and goes on from there", () => Effect.gen(function*() {
    const { host, join, beat, stopped } = yield* hosted()
    const near = yield* join("0", 1), far = yield* join("1", 4)
    const all = [host, near.client, far.client]
    yield* beat(50)
    yield* beat(1, player => player === "0" ? dash : go)
    yield* beat(9)
    /** What a pause and its end leave as they were: no rollback is their own, each peer keeps its lead, no step is lost. */
    const felt = () => ({
      rollbacks: all.map(({ session }) => session.progress().rollbacks),
      leads: [near.client.lead(), far.client.lead()],
      behind: ["0", "1"].map(player => host.session.confirmed.tick - car(host.session, player)!.x)
    })
    const before = felt()

    near.client.freeze(true)
    const at = yield* stopped
    yield* beat(20)
    for (const machine of all) {
      expect(ticks(machine)).toEqual([at, at])
      expect(machine.paused).toEqual({ by: "0", left: 30 })
    }
    const kept = host.session.checkpoint()
    yield* beat(200)
    for (const { session } of all) expect(session.checkpoint()).toBe(kept)
    expect(fuse(host.session)).toBe(0)
    expect(drift(host.session)).toBe(at)

    near.client.freeze(false)
    yield* beat(20)
    for (const machine of all) expect(machine.paused).toBeUndefined()
    expect(host.session.confirmed.tick).toBeGreaterThan(at + 10)
    expect(felt()).toEqual(before)
    // The dash cools down for sixty ticks of the match, however long it stood still in between.
    expect(car(host.session, "0")!.cooling).toBeGreaterThan(10 / 60)
    yield* beat(1, player => player === "0" ? dash : go)
    yield* beat(60)
    expect(car(host.session, "0")!.dashes).toBe(1)
    yield* beat(1, player => player === "0" ? dash : go)
    yield* beat(20)
    expect(car(host.session, "0")!.dashes).toBe(2)
    expect(fuse(host.session)).toBe(Math.round(100_000 / 60))
    expect(drift(host.session)).toBe(host.session.confirmed.tick)
  }))

  it.effect("stops a client that has predicted a whole window on that tick and not past it", () => Effect.gen(function*() {
    const { host, join, beat, stopped } = yield* hosted()
    const { client, link } = yield* join("0", 4)
    yield* beat(30)
    // The room is late for a moment and the client is not, so it runs out of ticks it may predict.
    link.advance(4)
    yield* settle
    for (let i = 0; i < 20; i++) yield* client.advance(go)
    client.freeze(true)
    // This press has no tick to go into, and then the match stops in front of it.
    yield* client.advance(dash)
    link.advance(4)
    yield* settle
    const [confirmed, predicted] = ticks(client)
    expect(predicted - confirmed).toBe(12)
    const at = yield* stopped
    expect(at).toBe(predicted)
    yield* beat(20)
    expect(ticks(client)).toEqual([at, at])
    client.freeze(false)
    yield* beat(20)
    expect(car(host.session, "0")!.dashes).toBe(0)
    client.freeze(true)
    yield* stopped
    yield* beat(20)
    expect(client.session.checkpoint()).toBe(host.session.checkpoint())
  }))

  it.effect("stops a page that has to catch up on that tick and not past it", () => Effect.gen(function*() {
    for (const missed of [5, 6, 7, 8]) {
      const { host, join, beat, stopped } = yield* hosted()
      const near = yield* join("0"), far = yield* join("1", 4)
      yield* beat(30)
      near.client.freeze(true)
      yield* beat(2)
      yield* beat(missed, player => player === "1" ? undefined : go)
      const at = yield* stopped
      yield* beat(20)
      for (const machine of [host, near.client, far.client]) expect(ticks(machine)).toEqual([at, at])
    }
  }))

  it.effect("waits for a member that went silent as long as a match that runs does", () => Effect.gen(function*() {
    const { host, join, beat, stopped } = yield* hosted()
    const near = yield* join("0"), far = yield* join("1")
    yield* beat(30)
    far.link.shape({ latency: 1, upstream: { loss: 1 } })
    near.client.freeze(true)
    const at = yield* stopped
    // Half a window is what a late frame is given, and it runs in beats once no tick does.
    const [confirmed] = ticks(host)
    expect(confirmed).toBeLessThan(at)
    yield* beat(10)
    for (const machine of [host, near.client, far.client]) expect(ticks(machine)).toEqual([at, at])
    near.client.freeze(false)
    yield* beat(20)
    const [now, predicted] = ticks(host)
    expect(now).toBeGreaterThan(at)
    expect(predicted - now).toBe(6)
  }))

  it.effect("says once a second how long is left", () => Effect.gen(function*() {
    const { connect, join, beat } = yield* hosted()
    const { client } = yield* join("0")
    const watching = yield* connect(null)
    yield* beat(30)
    client.freeze(true)
    yield* beat(302)
    const told = (yield* watching.client.drain)
      .map(packet => JSON.parse(String(packet)) as { readonly _tag: string; readonly pause: unknown })
      .filter(({ _tag }) => _tag === "Link").map(({ pause }) => pause)
    expect(told).toMatchObject([30, 29, 28, 27, 26, 25].map(left => ({ by: "0", left })))
  }))

  it.effect("forgets what a player does while the match stands still", () => Effect.gen(function*() {
    const { host, join, beat, stopped } = yield* hosted({}, 3)
    const near = yield* join("0"), far = yield* join("1")
    yield* beat(30)
    near.client.freeze(true)
    yield* beat(4)
    expect(near.client.paused).toBeDefined()
    // The pause is announced and the match still runs, so this one counts.
    yield* beat(1, player => player === "0" ? dash : go)
    yield* stopped
    yield* beat(10)
    // Nobody else has dashed yet, so nothing but the pause holds these back. The host plays the third member itself.
    yield* beat(5, player => player === "1" ? dash : go, { "2": dash })
    far.client.session.press("1", Pad.Dash)
    host.session.press("2", Pad.Dash)
    yield* beat(5)
    near.client.freeze(false)
    yield* beat(40)
    expect(["0", "1", "2"].map(player => car(host.session, player)!.dashes)).toEqual([1, 0, 0])
    yield* beat(1, player => player === "1" ? dash : go, { "2": dash })
    yield* beat(20)
    expect(["0", "1", "2"].map(player => car(host.session, player)!.dashes)).toEqual([1, 1, 1])
  }))

  it.effect("leaves a recording that plays straight through", () => Effect.gen(function*() {
    const { host, join, beat, stopped } = yield* hosted()
    const near = yield* join("0"), far = yield* join("1", 3)
    yield* beat(55)
    near.client.freeze(true)
    yield* stopped
    yield* beat(100)
    near.client.freeze(false)
    yield* beat(60)
    for (const { session } of [host, near.client, far.client]) {
      const recording = session.recording()!
      expect(recording.ticks).toHaveLength(session.confirmed.tick)
      const end = yield* Replay.verify(TrackGame, recording)
      expect(end.checkpoint).toBe(session.checkpoint())
    }
  }))
})

describe("an ask on a bad link", () => {
  it.effect("does nothing when it arrives after the release that followed it", () => Effect.gen(function*() {
    const { host, connect, beat, count } = yield* hosted()
    const link = yield* connect("0")
    yield* beat(10)
    const ask = (order: number, frozen: boolean) => link.client.send(host.wire.ask("track", { order, frozen }))
    yield* ask(2, false)
    yield* ask(1, true)
    expect(yield* count(40)).toEqual({ held: 0, still: 0 })
    yield* ask(3, true)
    yield* beat(3)
    expect(host.paused).toEqual({ by: "0", left: 30 })
    yield* ask(4, false)
    // The network delivers the first of them again.
    yield* ask(3, true)
    yield* beat(3)
    expect(host.paused).toBeUndefined()
  }))

  it.effect("takes effect once the link carries packets again, and so does letting go", () => Effect.gen(function*() {
    const { host, join, beat } = yield* hosted()
    const { client, link } = yield* join("0")
    yield* beat(30)
    const lossy = (loss: number) => link.shape({ latency: 1, upstream: { loss } })
    lossy(1)
    client.freeze(true)
    yield* beat(5)
    lossy(0)
    expect(host.paused).toBeUndefined()
    yield* beat(20)
    expect(host.paused).toEqual({ by: "0", left: 30 })
    lossy(1)
    client.freeze(false)
    yield* beat(5)
    lossy(0)
    expect(host.paused).toBeDefined()
    yield* beat(20)
    expect(host.paused).toBeUndefined()
    expect(client.paused).toBeUndefined()
    const before = host.session.confirmed.tick
    yield* beat(20)
    expect(host.session.confirmed.tick).toBe(before + 20)
  }))

  it.effect("ends the link when it makes no sense, and nothing else", () => Effect.gen(function*() {
    const { host, connect, count } = yield* hosted()
    const link = yield* connect("0")
    const packet = JSON.parse(host.wire.ask("track", { order: 1, frozen: true })) as {}
    yield* link.client.send(JSON.stringify({ ...packet, player: "1" }))
    expect(yield* count(40)).toEqual({ held: 0, still: 0 })
    expect(host.peers).toEqual([])
  }))
})

describe("a member who would hold the match for ever", () => {
  it.effect("has the time the host gives and no more", () => Effect.gen(function*() {
    const { join, beat, count } = yield* hosted({ pause: { seconds: 1 } })
    const { client } = yield* join("0")
    yield* join("1")
    yield* beat(30)
    client.freeze(true)
    // The time runs from the announcement on, so the match stands still for a little less.
    const { held, still } = yield* count(200)
    expect(held).toBe(60)
    expect(still).toBeGreaterThan(40)
    expect(still).toBeLessThan(60)
    expect(client.paused).toBeUndefined()
    client.freeze(false)
    yield* beat(5)
    client.freeze(true)
    expect(yield* count(200)).toEqual({ held: 0, still: 0 })
  }))

  it.effect("gains nothing by asking again and again, or on a new link", () => Effect.gen(function*() {
    const { host, join, beat, count } = yield* hosted({ pause: { seconds: 2 } })
    const first = yield* join("0")
    yield* join("1")
    yield* beat(30)
    const toggling = ({ client }: Machine) => (at: number) => client.freeze(at % 25 < 20)
    const before = yield* count(75, toggling(first))
    expect(before.held).toBeGreaterThan(50)
    expect(before.held).toBeLessThan(70)
    yield* first.link.client.close
    yield* beat(5)
    const again = yield* join("0")
    const after = yield* count(600, toggling(again))
    expect(before.held + after.held).toBe(120)
    expect(before.still + after.still).toBeLessThan(120)
    expect(host.paused).toBeUndefined()
  }))

  it.effect("lets the match go on when the link closes", () => Effect.gen(function*() {
    const { host, join, beat, stopped, count } = yield* hosted()
    const near = yield* join("0"), far = yield* join("1")
    yield* beat(30)
    near.client.freeze(true)
    yield* stopped
    yield* near.link.client.close
    yield* beat(5)
    expect(host.paused).toBeUndefined()
    expect(yield* count(30)).toEqual({ held: 0, still: 0 })
    expect(far.client.paused).toBeUndefined()
  }))

  it.effect("lets the match go on when the link of who paused breaks and takes its time to close", () => Effect.gen(function*() {
    const { host, stopped, beat } = yield* hosted({}, 1)
    const [here, there] = yield* Transport.pair({ capacity: 256 }), shut = yield* Deferred.make<void>()
    yield* host.link({ ...there, close: Effect.andThen(Deferred.await(shut), there.close) }, { players: 1, playing: [0] })
    yield* here.send(host.wire.ask("track", { order: 1, frozen: true }))
    yield* stopped
    yield* here.send("nonsense")
    yield* beat(5)
    expect(host.peers.filter(({ live }) => !live)).toHaveLength(1)
    expect(host.paused).toBeUndefined()
    yield* Deferred.succeed(shut, undefined)
  }))

  it.effect("hands the pause to another member who asks, on the same tick", () => Effect.gen(function*() {
    const { host, join, beat, stopped, count } = yield* hosted({ pause: { seconds: 2 } })
    const near = yield* join("0"), far = yield* join("1")
    yield* beat(30)
    near.client.freeze(true)
    yield* beat(5)
    far.client.freeze(true)
    const at = yield* stopped
    expect(host.paused).toEqual({ by: "0", left: 2 })
    near.client.freeze(false)
    expect((yield* count(30)).still).toBe(30)
    for (const machine of [host, near.client, far.client]) {
      expect(ticks(machine)).toEqual([at, at])
      expect(machine.paused).toEqual({ by: "1", left: 2 })
    }
    // The first one asks again and gets the rest of its own time once the second one has used all of theirs.
    near.client.freeze(true)
    const holders: (string | undefined)[] = []
    yield* count(200, () => void holders.push(host.paused?.by))
    expect(changes(holders)).toEqual(["1", "0", undefined])
  }))

  it.effect("cannot be a spectator", () => Effect.gen(function*() {
    const { host, connect, join, beat, count } = yield* hosted()
    yield* join("0")
    const watching = yield* join(null)
    const forging = yield* connect(null)
    watching.client.freeze(true)
    yield* forging.client.send(host.wire.ask("track", { order: 1, frozen: true }))
    expect(yield* count(60)).toEqual({ held: 0, still: 0 })
    expect(host.peers.map(({ live, received }) => ({ live, received })).slice(1))
      .toEqual([{ live: true, received: 0 }, { live: true, received: 1 }])
    yield* beat()
  }))

  it.effect("asks in vain where the host allows no pause", () => Effect.gen(function*() {
    const { host, join, beat, count } = yield* hosted({ pause: false })
    const { client } = yield* join("0")
    yield* beat(30)
    const { received } = host.peers[0]!
    client.freeze(true)
    expect(yield* count(120)).toEqual({ held: 0, still: 0 })
    expect(client.paused).toBeUndefined()
    // It sends a frame a beat, and asks no more once it was told that the host has heard it.
    expect(host.peers[0]!.received - received - 120).toBe(1)
  }))

  it.effect("needs a host that says for how long", () => Effect.gen(function*() {
    for (const seconds of [0, -1, NaN, Infinity]) {
      const opened = yield* Effect.exit(hosted({ pause: { seconds } }))
      expect(Exit.isFailure(opened) && Cause.squash(opened.cause)).toBeInstanceOf(RangeError)
    }
  }))
})

describe("whoever comes and goes during a pause", () => {
  it.effect("starts on the tick the match waits at and stays there", () => Effect.gen(function*() {
    const { host, join, beat, stopped } = yield* hosted()
    const near = yield* join("0")
    yield* beat(30)
    near.client.freeze(true)
    // The match has a few ticks left to run when this one joins, and only the start packet reaches it for a while.
    yield* beat(10)
    const [, running] = ticks(host)
    const early = yield* join("1", 3)
    for (let i = 0; i < 20; i++) yield* early.client.advance(go)
    const [, alone] = ticks(early.client)
    const at = yield* stopped
    expect(running).toBeLessThan(at)
    expect(alone).toBe(at)
    yield* beat(10)
    const late = yield* join(null, 3)
    expect(late.client.session.confirmed.tick).toBe(at)
    expect(late.client.paused).toEqual(host.paused)
    yield* beat(50)
    for (const { client } of [near, early, late]) expect(ticks(client)).toEqual([at, at])
    near.client.freeze(false)
    yield* beat(60)
    near.client.freeze(true)
    yield* stopped
    yield* beat(20)
    for (const { client } of [near, early, late]) expect(client.session.checkpoint()).toBe(host.session.checkpoint())
  }))

  it.effect("joins or leaves on the next tick that runs, and gets a car of its own", () => Effect.gen(function*() {
    const { host, join, beat, stopped } = yield* hosted({ maxPlayers: 3 }, 1)
    const near = yield* join("0")
    yield* join("1")
    yield* beat(40)
    expect(car(host.session, "1")!.x).toBeGreaterThan(30)
    near.client.freeze(true)
    const at = yield* stopped
    yield* host.leave("1")
    const second = yield* join("1"), third = yield* join("2")
    yield* beat(30)
    expect(host.members).toEqual(["0", "2", "3"])
    expect(host.session.confirmed).toMatchObject({ tick: at, roster: ["0", "1"] })
    near.client.freeze(false)
    yield* beat(30)
    expect(host.session.recording()!.players.slice(-1)).toEqual([
      { at: at + 1, players: present(["0", "2", "3"]) }
    ])
    expect(car(host.session, "2")!.x).toBeLessThan(30)
    near.client.freeze(true)
    yield* stopped
    yield* beat(20)
    for (const { client } of [near, second, third]) expect(client.session.checkpoint()).toBe(host.session.checkpoint())
  }))

  it.effect("is shown the paused tick by a host that projects, and nothing of who was the member before", () =>
    Effect.gen(function*() {
      const { host, connect, beat, stopped } = yield* hosted({ maxPlayers: 3, shows: board }, 1)
      const heard = (link: TestNetwork.Link) => Effect.map(link.client.drain, packets => packets.map(packet =>
        JSON.parse(String(packet)) as { readonly _tag: string; readonly tick?: number; readonly owner?: number }))
      const holder = yield* connect("0")
      yield* beat(30, undefined, { "1": go })
      yield* holder.client.send(host.wire.ask("track", { order: 1, frozen: true }))
      const at = yield* stopped
      yield* beat(10)
      expect(car(host.session, "1")!.x).toBeGreaterThan(20)

      const watching = yield* connect(null)
      yield* beat(5)
      expect((yield* heard(watching)).map(({ _tag, tick }) => ({ _tag, tick })))
        .toEqual([{ _tag: "Link", tick: undefined }, { _tag: "Full", tick: at }])

      yield* host.leave("1")
      const second = yield* connect("1")
      yield* beat(5)
      expect((yield* heard(second)).map(({ _tag }) => _tag)).toEqual(["Link"])
      yield* holder.client.send(host.wire.ask("track", { order: 2, frozen: false }))
      yield* beat(20)
      const views = (yield* heard(second)).filter(({ _tag }) => _tag !== "Link")
      expect(views[0]).toMatchObject({ _tag: "Full", add: [[1, "Spot", null, false, { x: null }], [2, "Spot", null, false, { x: 0 }]] })
      expect(views[0]!.tick).toBeGreaterThan(at)
    }))
})

/** A page whose player opens and closes a menu. The match behind it stands still for as long as the menu is open. */
const Keys = Input.actions("Page", { Menu: Input.button() })
const DefaultKeys = Input.bind(Keys, { Menu: [Input.key("Escape")] })
const menu = Effect.gen(function*() {
  const open = yield* Node.state(false)
  yield* Node.connect(Seat.anyone.pressed(Keys.Menu), () => open.update(open => !open))
  return open.get
})
class Online extends Node.Service<Online>()("Online", {
  make: Effect.fnUntraced(function*() {
    return { match: yield* Session.add("Match", TrackGame, { at: Session.room("track"), frozen: yield* menu }) }
  })
}) {}
class Watching extends Node.Service<Watching>()("Watching", {
  make: Effect.fnUntraced(function*() {
    return { match: yield* Replica.watch("Match", Board, { at: Session.room("track"), frozen: yield* menu }) }
  })
}) {}
const OnlineView = Browser.node(Online, h => h.div())
const WatchingView = Browser.node(Watching, h => h.div())
const linkOf = (page: { readonly match: { readonly link: Effect.Effect<Session.Link> } }) => page.match.link

/** Two pages in one match, which a server hosts, with the clocks of all three in step. */
const played = <Root extends Parameters<typeof linkOf>[0]>(
  open: Effect.Effect<Story.Local<Root>, never, Scope.Scope | Session.Transport>, shows?: typeof board
) =>
  Effect.gen(function*() {
    const host = yield* hosting({ ...(shows && { shows }) })
    let pagesIn = 0
    const rooms = Layer.succeed(Session.Transport)(Session.Transport.of({
      connect: () => Effect.gen(function*() {
        const [here, there] = yield* Transport.pair()
        yield* host.meet(String(pagesIn++), there)
        return here
      })
    }))
    const page = Effect.provide(open, rooms)
    const pages = [yield* page, yield* page] as const
    const beat = (times = 1) => Effect.gen(function*() {
      for (let i = 0; i < times; i++) {
        for (const story of pages) yield* Effect.orDie(story.tick()).pipe(Effect.provide(rooms))
        yield* settle
        yield* Effect.orDie(host.advance())
        yield* settle
      }
    })
    const press = (story: Story.Local<Root>, action: Input.Pressable) =>
      Effect.orDie(story.press(0, action)).pipe(Effect.provide(rooms))
    const links = Effect.forEach(pages, story => story.read(linkOf))
    for (let i = 0; (yield* links).some(link => link.status !== "live"); i++) {
      if (i === 200) throw new Error("The pages never joined the match")
      yield* beat()
    }
    yield* beat(20)
    return { host, pages, beat, press, links }
  })

describe("a page that freezes a match", () => {
  const settings = Effect.provide(Input.layer(DefaultKeys, PadKeys))
  const pauses = <Root extends Parameters<typeof linkOf>[0]>(
    page: Effect.Effect<Story.Local<Root>, never, Scope.Scope | Session.Transport>, shows?: typeof board
  ) => Effect.gen(function*() {
    const { host, pages, beat, press, links } = yield* played(page, shows)
    const live = (yield* links).map(({ room, status, member }) => ({ room, status, member }))
    expect(yield* links).toEqual(live)
    yield* press(pages[0], Keys.Menu)
    yield* beat(20)
    const paused = { by: "0", left: 30 }
    expect(yield* links).toEqual(live.map(link => ({ ...link, paused })))
    const at = host.session.confirmed.tick
    yield* press(pages[1], Pad.Dash)
    yield* beat(20)
    expect(ticks(host)).toEqual([at, at])
    yield* press(pages[0], Keys.Menu)
    yield* beat(20)
    expect(yield* links).toEqual(live)
    expect(host.session.confirmed.tick).toBeGreaterThan(at + 10)
    expect(car(host.session, "1")!.dashes).toBe(0)
    yield* press(pages[1], Pad.Dash)
    yield* beat(20)
    expect(car(host.session, "1")!.dashes).toBe(1)
  })
  it.live("pauses an online one for everybody, and every page can tell", () => pauses(Story.run(OnlineView).pipe(settings)))
  it.live("pauses a replicated one for everybody, and every page can tell", () =>
    pauses(Story.run(WatchingView).pipe(settings), board))
})
