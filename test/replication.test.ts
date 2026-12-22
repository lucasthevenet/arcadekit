import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Fiber, Latch, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { Session } from "arcadekit"
import { Replica, Interest } from "arcadekit/replication"
import { SessionAuth } from "arcadekit/rooms"
import * as Rooms from "../examples/rooms/directory.ts"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Dash, Race, Track } from "../examples/multiplayer/multiplayer.ts"
import { CourseLogic } from "../examples/rooms/rooms.ts"

const match = "final"
const contract = Replica.define({
  name: "race", version: 2, shared: Schema.String,
  owner: Schema.Struct({ secret: Schema.String, ready: Schema.Int }),
  entity: Schema.Struct({ x: Schema.Finite }),
  interpolate: (a, b, t) => ({ x: a.x + (b.x - a.x) * t })
})
const setup = (options: Replica.Limits & { every?: number; keyframeEvery?: number } = {}) =>
  contract.make({ game: Race,
    ...options,
    shared: () => "cup",
    owner: ({ model }, { player }) => ({ secret: player + "-only", ready: model.ready[player] }),
    entities: ({ model }) => Race.players.map(id => ({ id, x: model[id], y: 0, hidden: "server-only" })),
    id: car => car.id,
    interest: ({ model }, player) => player === null ? () => true :
      Interest.radius({ x: model[player], y: 0 }, { enter: 4, exit: 6 }),
    entity: car => ({ x: car.x })
  })
const initial = Track.initial({}, { players: Race.players.length })
const state = (tick: number, coral = tick, mint = 0) =>
  ({ ...initial, tick, model: { ...initial.model, coral, mint } })
const decoder = (history = 32) => Replica.receiver(contract, { player: "coral", match, signature: Race.signature, history })
const failure = (reason: Replica.Failure["reason"]) => (e: unknown) => e instanceof Replica.Failure && e.reason === reason

it("interest predicates support 2D and 3D hysteresis, boxes and regions", () => {
  const near = Interest.radius({ x: 1, y: 1, z: 1 }, { enter: 3, exit: 5 })
  assert.ok(near({ x: 1, y: 1, z: -2 }))
  assert.equal(near({ x: 1, y: 1 }), false)
  assert.equal(near({ x: 4, y: 1, z: 5 }), false)
  assert.ok(near({ x: 4, y: 1, z: 5 }, true))
  assert.throws(() => Interest.radius({ x: 0, y: 0 }, { enter: 3, exit: 2 }), RangeError)
  const box = Interest.box({ x: -2, y: 0 }, { x: 2, y: 1 })
  assert.ok(box({ x: 2, y: 1 }))
  assert.equal(box({ x: 2, y: 2 }), false)
  assert.throws(() => Interest.box({ x: 1, y: 0 }, { x: 0, y: 1 }), RangeError)
  const subscribed = Interest.regions<string>(["hub", "lake"])
  assert.ok(subscribed("lake"))
  assert.equal(subscribed("port"), false)
})

it("each connection sees only the selected rows and its own private state, including on the first snapshot", () => {
  const plan = setup()
  for (const player of ["coral", "mint", null] as const) {
    const publisher = plan.open(match, player)
    const client = Replica.receiver(contract, { player })
    const packet = publisher.snapshot(state(0, 9))!
    assert.doesNotMatch(packet, /server-only|checkpoint|seed|commands|sample|previous/)
    assert.doesNotMatch(packet, player === null ? /-only|owner/ : player === "coral" ? /mint/ : /coral/)
    assert.equal(client.receive(packet)._tag, "Full")
    assert.deepEqual(client.latest!.entities.map(row => row.id), player === null ? ["coral", "mint"] : [player])
    assert.equal(client.latest!.owner?.secret, player ? player + "-only" : undefined)
    assert.ok(Object.isFrozen(client.latest!.entities[0]!.value))
  }
})

it("ACK-relative deltas recover skipped packets and omit unchanged rows and owner values", () => {
  const publisher = setup().open(match, "coral")
  const client = decoder()
  const first = client.receive(publisher.snapshot(initial)!)
  assert.ok(publisher.control(first.reply))
  const skipped = publisher.snapshot(state(1, 1, 1))!
  const packet = publisher.snapshot(state(2, 2, 1))!
  const body = JSON.parse(packet)
  assert.deepEqual(body.put, [["coral", { x: 2 }], ["mint", { x: 1 }]])
  assert.equal(body.base, 0)
  assert.equal("shared" in body || "owner" in body, false)
  const accepted = client.receive(packet)
  assert.equal(accepted._tag, "Delta")
  assert.equal(client.receive(skipped)._tag, "Stale")
  publisher.control(accepted.reply)
  publisher.control(first.reply)
  const third = state(3, 3, 1)
  const changes = publisher.snapshot({ ...third, model: { ...third.model, ready: { coral: 17, mint: 4096 } } })!
  assert.equal(JSON.parse(changes).base, 2)
  assert.deepEqual(JSON.parse(changes).put, [["coral", { x: 3 }]])
  assert.doesNotMatch(changes, /4096|mint/)
  client.receive(changes)
  assert.equal(client.latest!.owner!.ready, 17)
  assert.equal(client.sample(1)!.owner!.ready, 17)
})

it("fractional ticks clamp to history, respect hysteresis and never interpolate across visibility gaps", () => {
  const pub = setup().open(match, "coral"), client = decoder(3)
  assert.equal(client.sample(0), undefined)
  const send = (tick: number, x: number, y: number) => {
    const packet = pub.snapshot(state(tick, x, y))!
    pub.control(client.receive(packet).reply)
    return JSON.parse(packet)
  }
  send(0, 0, 4)
  send(2, 2, 8)
  assert.deepEqual(client.sample(1.5)!.entities.map(e => e.value.x), [1.5, 7])
  assert.deepEqual(send(4, 4, 11).remove, ["mint"])
  assert.deepEqual(client.sample(1)!.entities.map(e => e.id), ["coral"])
  send(6, 6, 12)
  assert.equal(client.latest!.entities.length, 1)
  send(8, 8, 12)
  assert.deepEqual(client.sample(5)!.entities.map(e => e.value.x), [5, 12])
  assert.equal(client.sample(-1)!.tick, 4)
  send(10, 10, 14)
  assert.deepEqual(client.sample(8)!.entities.map(e => e.value.x), [8, 12])
  assert.deepEqual(client.sample(9)!.entities.map(e => e.value.x), [9, 13])
  assert.strictEqual(client.sample(100), client.latest)
  assert.throws(() => client.sample(NaN), RangeError)
})

it("missing baselines request a full view without partial application or reviving old acknowledgements", () => {
  const pub = setup().open(match, "coral"), client = decoder(1)
  pub.control(client.receive(pub.snapshot(initial)!).reply)
  const delayed = client.receive(pub.snapshot(state(1))!)
  const update = client.receive(pub.snapshot(state(2))!)
  assert.equal(update._tag, "Resync")
  assert.equal(client.latest!.tick, 1)
  pub.control(update.reply)
  pub.control(delayed.reply)
  const next = client.receive(pub.snapshot(state(3))!)
  assert.equal(next._tag, "Full")
  pub.control(next.reply)
  assert.equal(client.receive(pub.snapshot(state(4))!)._tag, "Delta")
})

it("rate limits, keyframes and sender history bound dependencies even when acknowledgements stall", () => {
  const pub = setup({ every: 2, keyframeEvery: 6, history: 2 }).open(match, "coral"), client = decoder()
  const send = (tick: number) => client.receive(pub.snapshot(state(tick))!)
  pub.control(send(0).reply)
  assert.equal(pub.snapshot(state(1)), undefined)
  const second = send(2)
  assert.equal(second._tag, "Delta")
  assert.equal(send(4)._tag, "Delta")
  pub.control(second.reply)
  const sixth = send(6)
  assert.equal(sixth._tag, "Full")
  assert.equal(send(8)._tag, "Full")
  pub.control(sixth.reply)
  assert.equal(send(10)._tag, "Delta")
  assert.throws(() => pub.snapshot(state(10)), failure("protocol"))
  assert.throws(() => setup({ every: 0 }), RangeError)
})

it("cross-session, forged or malformed messages cannot mutate a view or select a different audience", () => {
  const pub = setup().open(match, "coral"), client = decoder()
  const first = pub.snapshot(initial)!, full = JSON.parse(first)
  for (const patch of [{ version: 1 }, { name: "other" }, { player: "mint" }, { match: "other" },
    { game: "other" }, { owner: undefined }]) {
    assert.throws(() => client.receive(JSON.stringify({ ...full, ...patch })), failure("protocol"))
  }
  assert.throws(() => Replica.receiver(contract, { player: null }).receive(JSON.stringify({ ...full, player: null })),
    failure("protocol"))
  const ack = client.receive(first).reply
  pub.control(ack)
  assert.throws(() => setup().open(match, "coral").control(ack), failure("protocol"))
  assert.throws(() => pub.control(JSON.stringify({ ...JSON.parse(ack), tick: 3 })), failure("protocol"))
  assert.throws(() => pub.control(JSON.stringify({ ...JSON.parse(ack), player: "mint" })), failure("malformed"))
  const next = pub.snapshot(state(1))!, delta = JSON.parse(next), before = client.latest
  for (const patch of [{ put: [...delta.put, ...delta.put] }, { remove: ["coral"] }, { extra: 0 },
    { remove: ["unknown"] }, { put: [["id", { x: "bad" }]] }, { put: [["a", { x: 1, secret: 1 }]] }]) {
    assert.throws(() => client.receive(JSON.stringify({ ...delta, ...patch })), failure("malformed"))
    assert.strictEqual(client.latest, before)
  }
  assert.throws(() => client.receive(setup().open(match, "coral").snapshot(state(3))!), failure("protocol"))
  assert.throws(() => client.receive("["), failure("malformed"))
  assert.equal(client.receive(next)._tag, "Delta")
})

it("projections reject excess fields, duplicate IDs and oversized packets before publication", () => {
  const plain = Replica.define({ name: "x", version: 1, shared: Schema.Int, entity: Schema.Struct({ x: Schema.Int }) })
  const publish = (extra: boolean) => plain.make({ game: Race,
    entities: () => [1, 2], interest: () => () => true, id: () => "repeat",
    shared: () => 0, entity: x => extra ? { x, leak: "unexpected" } : { x }
  }).open(match, null)
  for (const extra of [true, false]) assert.throws(() => publish(extra).snapshot(initial), failure("projection"))
  assert.throws(() => setup({ maxEntities: 1 }).open(match, null).snapshot(initial), failure("limit"))
  assert.throws(() => setup({ maxPacketBytes: 5 }).open(match, null).snapshot(initial), failure("limit"))
  const packet = setup().open(match, "coral").snapshot(initial)!
  assert.throws(() => Replica.receiver(contract, { player: "coral", maxEntities: 1 }).receive(packet), failure("limit"))
  assert.throws(() => Replica.receiver(contract, { player: "coral", maxPacketBytes: packet.length - 1 }).receive(packet),
    failure("limit"))
})

it.effect("only confirmed views cross the wire and spectators can acknowledge but never control a player", () =>
  Effect.gen(function*() {
    const server = yield* ServerHost.open(Race, {}, { match, replication: setup(), confirmationDelay: 1 })
    const [client, wire] = yield* Transport.pair(), [observer, feed] = yield* Transport.pair()
    const packets: string[] = []
    yield* Effect.forkScoped((yield* server.claim({ player: "coral" })).serve({
      ...wire, send: packet => Effect.andThen(Effect.sync(() => { packets.push(packet) }), wire.send(packet))
    }), { startImmediately: true })
    yield* server.advance
    yield* server.advance
    const observing = yield* Effect.forkScoped(server.spectate(feed))
    const player = yield* Replica.player(contract, Race, "coral", client, { match })
    const watch = yield* Replica.spectator(contract, observer, { match })
    assert.equal(player.latest.tick, 1)
    yield* player.send(2, { move: 1 }, [new Dash()])
    while ((yield* server.stats).peers[0]!.received === 0) yield* Effect.yieldNow
    assert.equal(yield* server.read(s => s.rollbacks), 1)
    assert.equal(packets.length, 1)
    yield* server.advance
    const view = yield* player.next, publicView = yield* watch.next
    assert.equal(view.owner!.ready, 32)
    assert.ok(view.entities[0]!.value.x > 6)
    assert.equal(view.entities.length, 1)
    assert.equal(publicView.owner, undefined)
    assert.equal(publicView.entities.length, 2)
    assert.equal(player.latest.tick, 2)
    assert.equal(player.stats.delta, 1)
    assert.equal(player.stats.bytes, packets.reduce((sum, p) => sum + Buffer.byteLength(p), 0))
    assert.doesNotMatch(packets.join(""), /checkpoint|dash|mint-only|"Frame"|sample/)
    yield* observer.send(JSON.stringify({ _tag: "Input" }))
    const error = yield* Effect.flip(Fiber.join(observing))
    assert.ok(error instanceof ServerHost.SpectatorRejected && error.reason === "input")
    yield* server.advance
    assert.equal((yield* player.next).tick, 3)
    yield* server.stop
    assert.equal((yield* Effect.flip(player.next))._tag, "TransportFailure")
  }), 5000)

it.effect("the scoped client recovers an evicted baseline and sends input using public metadata alone", () =>
  Effect.gen(function*() {
    const [client, remote] = yield* Transport.pair()
    const pub = setup().open(match, "coral")
    const { input, players, messages, hashInterval, signature } = Race
    yield* remote.send(pub.snapshot(initial)!)
    const reader = yield* Replica.player(contract, { input, players, messages, hashInterval, signature },
      "coral", client, { history: 1 })
    pub.control(yield* remote.receive)
    yield* remote.send(pub.snapshot(state(1))!)
    assert.equal((yield* reader.next).tick, 1)
    // Simulate a lost ACK. The server will continue to reference tick zero.
    yield* remote.receive
    yield* remote.send(pub.snapshot(state(2))!)
    const receiving = yield* Effect.forkScoped(reader.next)
    const request = yield* remote.receive
    assert.equal(JSON.parse(request)._tag, "Resync")
    pub.control(request)
    yield* remote.send(pub.snapshot(state(3))!)
    assert.equal((yield* Fiber.join(receiving)).tick, 3)
    pub.control(yield* remote.receive)
    assert.equal(reader.stats.resync, 1)
    assert.equal(reader.stats.full, 2)
    yield* reader.send(5, { move: 1 }, [new Dash()])
    const submitted = JSON.parse(yield* remote.receive)
    assert.equal(submitted.player, "coral")
    assert.equal(submitted.match, match)
    assert.deepEqual([submitted.input, submitted.commands], [{ move: 1 }, [{ id: 1, value: { _tag: "Dash" } }]])
    assert.equal((yield* Effect.flip(reader.send(6, { move: Infinity })))._tag, "ReplicationFailure")
  }), 5000)

it.effect("a blocked writer coalesces unsent views and receives a usable latest snapshot", () =>
  Effect.gen(function*() {
    const server = yield* ServerHost.open(Race, {}, { match, replication: setup(), sendCapacity: 1 })
    const [client, wire] = yield* Transport.pair()
    const entered = Latch.makeUnsafe(), release = Latch.makeUnsafe()
    yield* Effect.forkScoped((yield* server.claim({ player: "coral" })).serve({
      ...wire, send: packet => Effect.andThen(entered.open, Effect.andThen(release.await, wire.send(packet)))
    }), { startImmediately: true })
    yield* server.advance
    yield* entered.await
    for (let tick = 2; tick <= 45; tick++) yield* server.advance
    assert.equal((yield* server.stats).peers[0]!.queued, 1)
    yield* release.open
    const reader = yield* Replica.player(contract, Race, "coral", client)
    assert.equal(reader.latest.tick, 1)
    assert.equal((yield* reader.next).tick, 45)
    assert.equal(reader.stats.full, 2)
    assert.equal((yield* server.stats).overflows, 0)
  }), 5000)

it.effect("a failed projection closes just that peer and never falls back to a raw checkpoint", () =>
  Effect.gen(function*() {
    const replication = contract.make({ game: Race,
      entities: () => [], interest: () => () => false, id: () => "", entity: () => ({ x: 0 }), shared: () => "cup",
      owner(state, { player }) {
        if (player === "mint" || state.tick > 2) throw new Error("projection")
        return { secret: player, ready: 0 }
      }
    })
    const server = yield* ServerHost.open(Race, {}, { match, replication })
    const [client, wire] = yield* Transport.pair(), [visitor, feed] = yield* Transport.pair()
    const [other, broken] = yield* Transport.pair()
    const failed = yield* Effect.forkScoped((yield* server.claim({ player: "mint" })).serve(broken), { startImmediately: true })
    yield* server.advance
    assert.equal((yield* Effect.flip(Fiber.join(failed)))._tag, "ReplicationFailure")
    assert.equal((yield* Effect.flip(other.receive)).reason, "closed")
    const playing = yield* Effect.forkScoped((yield* server.claim({ player: "coral" })).serve(wire), { startImmediately: true })
    yield* server.advance
    yield* Effect.forkScoped(server.spectate(feed))
    assert.equal(JSON.parse(yield* client.receive)._tag, "Full")
    const observer = yield* Replica.spectator(contract, visitor)
    yield* server.advance
    assert.equal((yield* Effect.flip(Fiber.join(playing)))._tag, "ReplicationFailure")
    assert.equal((yield* Effect.flip(client.receive)).reason, "closed")
    assert.equal((yield* observer.next).tick, 3)
  }), 5000)

it.effect("control traffic has a separate bounded budget and cannot submit input on another seat", () =>
  Effect.gen(function*() {
    const server = yield* ServerHost.open(Race, {}, { match, replication: setup(), inputBudget: 1 })
    const [client, wire] = yield* Transport.pair(), [viewer, feed] = yield* Transport.pair()
    const task = yield* Effect.forkScoped(server.spectate(feed))
    const ack = Replica.receiver(contract, { player: null }).receive(yield* viewer.receive).reply
    for (let i = 0; i < 5; i++) yield* viewer.send(ack)
    const overflow = yield* Effect.flip(Fiber.join(task))
    assert.ok(overflow instanceof Transport.Failure && overflow.reason === "backpressure")
    const playing = yield* Effect.forkScoped((yield* server.claim({ player: "coral" })).serve(wire), { startImmediately: true })
    yield* server.advance
    assert.equal(JSON.parse(yield* client.receive).player, "coral")
    yield* client.send(JSON.stringify({ _tag: "Input", version: 2, match, signature: Race.signature,
      player: "mint", tick: 1, input: { move: 1 }, commands: [] }))
    assert.equal((yield* Effect.flip(Fiber.join(playing)))._tag, "InvalidPacket")
  }), 5000)

it.effect("room membership binds a fresh private stream on reconnect and keeps viewers public", () =>
  Effect.gen(function*() {
    const auth = yield* SessionAuth.guests()
    const a = (yield* auth.issue("A")).credential
    const b = (yield* auth.issue("B")).credential
    const c = (yield* auth.issue("C")).credential
    const rooms = yield* Rooms.open(at => Session.online(CourseLogic, at), {
      authenticate: auth.authenticate, teams: ["sun", "sea"], server: { signature: "cup/replica", dt: 1 / 30 }
    })
    const host = yield* rooms.create(a), other = yield* rooms.join(b, host.room)
    yield* host.setReady(true)
    yield* other.setReady(true)
    yield* host.start
    const spectator = yield* rooms.spectate(c, host.room)
    assert.equal((yield* spectator.read).phase, "playing")
    // The room seats the members of the match; a replicated feed of that match is still served by `ServerHost`
    // until `Replica` moves onto session hosts, so the two sides run beside each other here.
    const server = yield* ServerHost.open(Race, {}, { match: host.room, replication: setup(), maxSpectators: 1 })
    const [observer, feed] = yield* Transport.pair(), [client, remote] = yield* Transport.pair()
    yield* Effect.forkScoped(server.spectate(feed))
    // Each link holds the seat only while it lasts, which is what the room does for a membership of its own.
    const coral = (link: Transport.Connection) =>
      Effect.scoped(Effect.flatMap(server.claim({ player: "coral" }), seat => seat.serve(link)))
    const running = yield* Effect.forkScoped(coral(remote), { startImmediately: true })
    const watch = yield* Replica.spectator(contract, observer)
    yield* server.advance
    const first = JSON.parse(yield* client.receive)
    assert.equal(first.owner.secret, "coral-only")
    yield* host.disconnect
    yield* client.close
    // Closing this page's end of the feed is what the old host hears, and it keeps serving the rest of the match.
    const ended = yield* Effect.flip(Fiber.join(running))
    assert.ok(ended instanceof Transport.Failure && ended.reason === "closed")
    const resumed = yield* rooms.reconnect(a, host.resumeToken)
    assert.equal(resumed.id, host.id)
    for (let at = 0; at < 3; at++) {
      yield* TestClock.adjust(17)
      yield* server.advance
    }
    const [next, connection] = yield* Transport.pair()
    yield* Effect.forkScoped(coral(connection), { startImmediately: true })
    // A membership that comes back gets the whole state again, on the first tick its new link is there for.
    yield* server.advance
    const fresh = JSON.parse(yield* next.receive)
    assert.equal(fresh._tag, "Full")
    assert.equal(fresh.match, first.match)
    assert.notEqual(fresh.stream, first.stream)
    assert.equal(fresh.tick, 5)
    assert.equal(fresh.owner.secret, "coral-only")
    assert.equal((yield* watch.next).owner, undefined)
  }), 5000)

it.effect("a replicated player's late command applies once and a reconnect numbers above the host's floor", () =>
  Effect.gen(function*() {
    const server = yield* ServerHost.open(Race, {}, { match, replication: setup() })
    const frames = yield* Effect.forkScoped(Stream.runCollect(server.frames), { startImmediately: true })
    const member = yield* server.claim({ player: "coral" })
    const connect = Effect.gen(function*() {
      const [client, wire] = yield* Transport.pair()
      const sent: string[] = []
      const serving = yield* Effect.forkScoped(member.serve(wire), { startImmediately: true })
      do { yield* server.advance } while (!(yield* server.read(s => s.confirmed.players[0]!.present)))
      const player = yield* Replica.player(contract, Race, "coral", {
        ...client, send: packet => Effect.andThen(Effect.sync(() => { sent.push(packet) }), client.send(packet))
      }, { match })
      return { client, sent, serving, player }
    })
    const received = (count: number) => Effect.gen(function*() {
      while (((yield* server.stats).peers[0]?.received ?? 0) < count) yield* Effect.yieldNow
    })
    const first = yield* connect
    for (let i = 0; i < 3; i++) yield* server.advance
    yield* first.player.send(2, {}, [new Dash()])
    const late = first.sent.find(packet => JSON.parse(packet)._tag === "Input")!
    yield* first.client.send(late)
    yield* received(2)
    yield* server.advance
    while (first.player.latest.tick < 5) yield* first.player.next
    assert.equal(first.player.latest.owner!.ready, 5 + 30)
    yield* server.advance
    yield* first.player.close
    assert.equal((yield* Effect.flip(Fiber.join(first.serving)))._tag, "TransportFailure")
    const second = yield* connect
    yield* second.player.send(9, {}, [new Dash()])
    const resent = second.sent.find(packet => JSON.parse(packet)._tag === "Input")!
    assert.deepEqual(JSON.parse(resent).commands, [{ id: 2, value: { _tag: "Dash" } }])
    yield* received(1)
    yield* server.advance
    yield* server.stop
    const receipts = Array.from(yield* Fiber.join(frames), frame => frame.receipts.map(r => [r.tick, r.message._tag]))
    assert.deepEqual(receipts.flat(), [[5, "Dash"], [9, "Dash"]])
  }), 5000)
