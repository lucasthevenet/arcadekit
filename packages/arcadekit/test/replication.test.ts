/** The packets of a replicated view, between one publisher and one receiver with no host around them. */
import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, References, Schema } from "effect"
import { Input, Node, Player, Session } from "arcadekit"
import { Interest, Replica } from "arcadekit/replication"
import { Transport } from "arcadekit/transport"
import { type Hosted, many, openHost, shared } from "./hosting.ts"

const match = "final"
const racers = ["coral", "mint"] as const
const Cars = Schema.Struct({
  coral: Schema.Finite, mint: Schema.Finite, ready: Schema.Struct({ coral: Schema.Int, mint: Schema.Int })
})
class Track extends Node.Service<Track>()("Track", {
  make: () => Effect.map(Node.state<typeof Cars.Type>({ coral: 0, mint: 0, ready: { coral: 0, mint: 0 } }), cars => cars.get)
}) {}
const TrackGame = Node.simulation(Track, { shows: { model: Cars, read: cars => cars } })
const roster = racers.map(id => Player.Id.make(id))
const session = Effect.runSync(shared(many(TrackGame, { room: match, seats: 2 })))
/** The game of a commit with the cars wherever the test wants them. */
const gameOf = (cars: typeof Cars.Type) => ({
  read(what: (root: Effect.Effect<typeof Cars.Type>) => unknown) {
    const answer = what(Effect.succeed(cars))
    return Effect.isEffect(answer) ? Effect.runSync(answer as Effect.Effect<unknown>) : answer
  }
}) as never
const initial = {
  ...session.confirmed, game: gameOf({ coral: 0, mint: 0, ready: { coral: 0, mint: 0 } }),
  roster, players: roster.map((id, slot) => ({ id, slot, here: true }))
}

const contract = Replica.Contract("race", {
  version: 2, shared: Schema.String,
  owner: Schema.Struct({ secret: Schema.String, ready: Schema.Int }),
  entity: Schema.Struct({ x: Schema.Finite })
})
const projection = (options: Replica.Delivery = {}) =>
  Replica.deliver(Replica.implement(contract, TrackGame, {
    shared: () => "cup",
    owner: cars => Effect.zipWith(cars, Player.Me, ({ ready }, { id }) => ({ secret: id + "-only", ready: ready[id as string as "coral"] ?? 0 })),
    entities: {
      from: cars => Effect.map(cars, cars => racers.map(id => ({ id, x: cars[id], y: 0, hidden: "server-only" }))),
      id: car => car.id, value: car => ({ x: car.x })
    },
    interest: cars => Interest.any(
      Interest.spectator(() => true),
      Interest.player(Effect.zipWith(cars, Player.Me, (cars, { id }) =>
        Interest.radius({ x: cars[id as string as "coral"] ?? 0, y: 0 }, { enter: 4, exit: 6 }))))
  }), options)
/** A commit at any tick. */
const state = (tick: number, coral = tick, mint = 0, ready = { coral: 0, mint: 0 }): typeof initial =>
  ({ ...initial, tick, game: gameOf({ coral, mint, ready }) })
const decoder = (history = 32) => Replica.receiver(contract, { player: "coral", match, history })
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
  const plan = projection()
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
  const publisher = projection().open(match, "coral")
  const client = decoder()
  const first = client.receive(publisher.snapshot(initial)!)
  publisher.control(first.reply)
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
  const changes = publisher.snapshot(state(3, 3, 1, { coral: 17, mint: 4096 }))!
  assert.equal(JSON.parse(changes).base, 2)
  assert.deepEqual(JSON.parse(changes).put, [["coral", { x: 3 }]])
  assert.doesNotMatch(changes, /4096|mint/)
  client.receive(changes)
  assert.equal(client.latest!.owner!.ready, 17)
})

it("missing baselines request a full view without partial application or reviving old acknowledgements", () => {
  const pub = projection().open(match, "coral"), client = decoder(1)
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
  const pub = projection({ every: 2, keyframeEvery: 6, history: 2 }).open(match, "coral"), client = decoder()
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
  assert.throws(() => projection({ every: 0 }), RangeError)
})

it("cross-session, forged or malformed messages cannot mutate a view or select a different audience", () => {
  const pub = projection().open(match, "coral"), client = decoder()
  const first = pub.snapshot(initial)!, full = JSON.parse(first)
  for (const patch of [{ version: 1 }, { name: "other" }, { player: "mint" }, { match: "other" },
    { owner: undefined }]) {
    assert.throws(() => client.receive(JSON.stringify({ ...full, ...patch })), failure("protocol"))
  }
  assert.throws(() => Replica.receiver(contract, { player: null }).receive(JSON.stringify({ ...full, player: null })),
    failure("protocol"))
  const ack = client.receive(first).reply
  pub.control(ack)
  assert.throws(() => projection().open(match, "coral").control(ack), failure("protocol"))
  assert.throws(() => pub.control(JSON.stringify({ ...JSON.parse(ack), tick: 3 })), failure("protocol"))
  assert.throws(() => pub.control(JSON.stringify({ ...JSON.parse(ack), player: "mint" })), failure("malformed"))
  const next = pub.snapshot(state(1))!, delta = JSON.parse(next), before = client.latest
  for (const patch of [{ put: [...delta.put, ...delta.put] }, { remove: ["coral"] }, { extra: 0 },
    { remove: ["unknown"] }, { put: [["id", { x: "bad" }]] }, { put: [["a", { x: 1, secret: 1 }]] }]) {
    assert.throws(() => client.receive(JSON.stringify({ ...delta, ...patch })), failure("malformed"))
    assert.strictEqual(client.latest, before)
  }
  assert.throws(() => client.receive(projection().open(match, "coral").snapshot(state(3))!), failure("protocol"))
  assert.throws(() => client.receive("["), failure("malformed"))
  assert.equal(client.receive(next)._tag, "Delta")
})

it("projections reject excess fields, duplicate IDs and oversized packets before publication", () => {
  const plain = Replica.Contract("x", { version: 1, shared: Schema.Int, entity: Schema.Struct({ x: Schema.Int }) })
  const publish = (extra: boolean) => Replica.implement(plain, TrackGame, {
    shared: () => 0, entities: { from: () => [1, 2], id: () => "repeat", value: x => extra ? { x, leak: "unexpected" } : { x } },
    interest: () => Interest.all
  }).open(match, null)
  for (const extra of [true, false]) assert.throws(() => publish(extra).snapshot(initial), failure("projection"))
  assert.throws(() => projection({ maxEntities: 1 }).open(match, null).snapshot(initial), failure("limit"))
  assert.throws(() => projection({ maxPacketBytes: 5 }).open(match, null).snapshot(initial), failure("limit"))
  const packet = projection().open(match, "coral").snapshot(initial)!
  assert.throws(() => Replica.receiver(contract, { player: "coral", maxEntities: 1 }).receive(packet), failure("limit"))
  assert.throws(() => Replica.receiver(contract, { player: "coral", maxPacketBytes: packet.length - 1 }).receive(packet),
    failure("limit"))
})

/** One connection to the host, and what it was sent. */
const connect = (host: Hosted, player: string | null) => Effect.gen(function*() {
  const [link, remote] = yield* Transport.pair()
  yield* host.serve(player, remote)
  return link
})
/** The room says other things over the same link as its views, such as whom it plays. */
const isView = (packet: Transport.Packet): packet is string => JSON.parse(String(packet))._tag !== "Link"
const viewOf = (link: Transport.Connection): Effect.Effect<string, Transport.Failure> =>
  Effect.flatMap(link.receive, packet => isView(packet) ? Effect.succeed(packet) : viewOf(link))
/** A match of the players "0" and "1", in which a tick waits one tick for a player who says nothing. */
it.effect("what is the same for everybody is asked of the game once for a commit, however many look", () => Effect.gen(function*() {
  let shared = 0, sources = 0, values = 0, looks = 0
  class Dots extends Node.Service<Dots>()("Dots", { make: Effect.map(Node.state(7), n => ({ n: n.get })) }) {}
  const Game = Node.simulation(Dots, { players: 4 })
  const view = Replica.Contract("Dots", { version: 1, shared: Schema.Int, entity: Schema.Int })
  const shown = Replica.implement(view, Game, {
    shared: ({ n }) => Effect.map(n, n => (shared++, n)),
    entities: { from: () => Effect.sync(() => (sources++, [0, 1, 2, 9])), id: String, value: n => (values++, n) },
    interest: _ => Interest.player(Effect.map(Player.Me, ({ slot }) => (looks++, n => n !== slot && n !== 9)))
  })
  const session = yield* Session.run(Game, { people: 4 })
  yield* session.tick()
  for (const { id } of session.confirmed.players) shown.open(match, id).snapshot(session.confirmed)
  shown.open(match, null).snapshot(session.confirmed)
  // Nobody gets the last one, so nothing is made of it.
  assert.deepEqual([shared, sources, values, looks], [1, 1, 3, 4])
}).pipe(Effect.scoped))

/** What a viewer gets of a view that is all entities. */
const given = <X>(from: readonly X[], id: (item: X) => string, interest: Interest.Interest<X, Interest.Viewer>, player: string | null) => {
  const view = Replica.Contract("Bare", { version: 1, shared: Schema.Null, entity: Schema.String })
  const packet = Replica.implement(view, TrackGame, {
    shared: () => null, entities: { from: () => from, id, value: id }, interest: () => interest
  }).open(match, player).snapshot(initial)!
  return (JSON.parse(packet) as { readonly put: readonly (readonly [string, string])[] }).put.map(([id]) => id)
}

it("what is wrong with an id of the things that a viewer does not get never shows", () => {
  const hides = Interest.everybody<string>(id => id === "seen")
  assert.deepEqual(given(["", "seen", "twice", "twice"], id => id, hides, null), ["seen"])
  assert.throws(() => given(["", "seen"], id => id, Interest.all, null), failure("projection"))
})

it("what anybody gets is said for players and spectators apart, and together it is all of it", () => {
  const all = ["open", "played", "watched", "secret"], is = (name: string) => (id: string) => id === name
  const interest = Interest.any(
    Interest.everybody(is("open")), Interest.spectator(is("watched")),
    Interest.player(Effect.map(Player.Me, ({ id }) => (item: string) => id === "coral" && item === "played"))
  )
  assert.deepEqual([null, "coral", "mint"].map(player => given(all, id => id, interest, player)), [["open", "watched"], ["open", "played"], ["open"]])
  assert.deepEqual(given(all, id => id, Interest.all, null), all)
})

it("a projection that is sent in another way twice keeps what was said before", () => {
  const publisher = Replica.deliver(Replica.deliver(projection(), { every: 3, maxEntities: 1 }), { maxEntities: 10 }).open(match, "coral")
  const sent = Array.from({ length: 7 }, (_, tick) => publisher.snapshot(state(tick)) !== undefined)
  assert.deepEqual(sent, [true, false, false, true, false, false, true])
})

const open = (replication?: ReturnType<typeof projection>) =>
  openHost(many(TrackGame, { room: match, seats: 2 }), { confirmationDelay: 1, ...(replication && { shows: replication }) })

it.live("a view that cannot be made closes that peer alone and never falls back to the checkpoint", () =>
  Effect.gen(function*() {
    const host = yield* open(Replica.implement(contract, TrackGame, {
      entities: { from: () => [], id: () => "", value: () => ({ x: 0 }) }, interest: () => Interest.all, shared: () => "cup",
      owner: () => Effect.zipWith(Player.Me, Node.tick, ({ id }, tick) => {
        if (id === "1" || tick > 2) throw new Error("projection")
        return { secret: id as string, ready: 0 }
      })
    }))
    const mint = yield* connect(host, "1"), coral = yield* connect(host, "0"), watcher = yield* connect(host, null)
    for (let i = 0; i < 2; i++) yield* host.advance()
    assert.equal((yield* Effect.flip(viewOf(mint))).reason, "closed")
    assert.equal(JSON.parse(yield* viewOf(coral))._tag, "Full")
    for (let i = 0; i < 2; i++) yield* host.advance()
    assert.deepEqual(host.peers.map(({ player }) => player), [null])
    const packets = [yield* viewOf(watcher), yield* viewOf(watcher), yield* viewOf(watcher)]
    // With both players gone the host waits for nobody, so it settles two ticks at once and shows the newer one.
    assert.deepEqual(packets.map(packet => JSON.parse(packet).tick), [1, 2, 4])
    assert.doesNotMatch(packets.join(""), /checkpoint|seed|owner/)
  }).pipe(Effect.provideService(References.MinimumLogLevel, "None")))

it.live("a link that takes nothing keeps one unsent view, and then hears the newest one", () => Effect.gen(function*() {
  const host = yield* open(projection())
  const [link, remote] = yield* Transport.pair()
  const held: Array<() => void> = []
  yield* host.serve("0", {
    ...remote, send: packet => isView(packet)
      ? Effect.andThen(Effect.callback<void>(resume => { held.push(() => resume(Effect.void)) }), remote.send(packet))
      : remote.send(packet)
  })
  const client = Replica.receiver(contract, { player: "0" })
  for (let tick = 1; tick <= 46; tick++) yield* host.advance()
  assert.ok(host.peers[0]!.queued <= 1)
  assert.equal(held.length, 1)
  held[0]!()
  assert.equal(client.receive(yield* viewOf(link)).reply !== undefined && client.latest!.tick, 1)
  yield* Effect.yieldNow
  yield* host.advance()
  while (held.length < 2) yield* Effect.yieldNow
  held[1]!()
  const second = client.receive(yield* viewOf(link))
  assert.equal(second._tag, "Full")
  assert.ok(client.latest!.tick >= 2)
}))

it.live("a frame sent for another member, or by a spectator, is never played", () => Effect.gen(function*() {
  const host = yield* open()
  const one = yield* connect(host, "1"), watcher = yield* connect(host, null), zero = yield* connect(host, "0")
  const forged = { actions: { "Pad.X": 1 }, groups: [] }
  yield* watcher.send(host.wire.input(match, 1, { "1": forged }))
  yield* zero.send(host.wire.input(match, 1, { "0": Input.neutral }))
  yield* one.send(host.wire.input(match, 1, { "0": forged, "1": Input.neutral }))
  for (let i = 0; i < 3; i++) yield* host.advance()
  assert.deepEqual(host.peers.map(peer => [peer.player, peer.received, peer.heard]), [["1", 1, 1], [null, 1, 0], ["0", 1, 1]])
  assert.deepEqual(host.session.line.inputAt(1)!.frames, { "0": Input.neutral, "1": Input.neutral })
}))

it.live("closing the host ends the connections it served", () => Effect.gen(function*() {
  const link = yield* Effect.scoped(Effect.flatMap(open(), host => connect(host, "1")).pipe(
    Effect.tap(link => link.receive)
  ))
  assert.equal((yield* Effect.flip(link.receive)).reason, "closed")
}))
