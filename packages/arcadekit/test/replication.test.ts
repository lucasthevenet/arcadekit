/** The packets of a replicated view, between one publisher and one receiver with no host around them. */
import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Option, References, Schema } from "effect"
import { Input, Node, Player, Session } from "arcadekit"
import { Interest, Replica } from "arcadekit/replication"
import { Transport } from "arcadekit/transport"
import { type Hosted, many, openHost } from "./hosting.ts"

const match = "final"
/** Where the cars are after the next tick, and what only each of their drivers may know. The tests say it. */
let script = { x: [0, 0], ready: [0, 0] }

/** What is below a cup that somebody sees: the cars near them. */
class Cup extends Node.Contract<Cup>()("Cup", { name: Schema.String }) {}
class Car extends Node.Contract<Car>()("Car", {
  slot: Schema.Int, x: Schema.Finite, secret: Schema.NullOr(Schema.String), ready: Schema.NullOr(Schema.Int)
}) {}
const listing = Replica.define({ name: "race", version: 2, nodes: [Cup, Car] })

class CarRules extends Node.Service<CarRules>()("CarRules", {
  make: Effect.gen(function*() {
    const { id, slot } = yield* Player.Me, x = yield* Node.state(0), ready = yield* Node.state(0)
    yield* Node.process(Effect.suspend(() => Effect.andThen(x.set(script.x[slot]!), ready.set(script.ready[slot]!))))
    return { id, slot, x: x.get, ready: ready.get, hidden: "server-only" }
  })
}) {}
class Track extends Node.Service<Track>()("Track", {
  make: Effect.gen(function*() {
    const cars = yield* Player.each("Cars", CarRules), age = yield* Node.state(0)
    yield* Node.process(age.update(n => n + 1))
    return { of: cars.of, age: age.get }
  })
}) {}
const TrackGame = Node.simulation(Track, { players: 2 })

const road = Replica.perViewer(Effect.fnUntraced(function*({ player }) {
  const mine = player && Option.getOrUndefined(yield* (yield* Track).of(player.id))
  return mine ? Interest.radius({ x: yield* mine.x, y: 0 }, { enter: 4, exit: 6 }) : () => true
}))
const shown = [
  Replica.implement(Cup, Track, () => ({ name: "cup" })),
  Replica.implement(Car, CarRules, Effect.fnUntraced(function*({ id, slot, x, ready }, viewer, known) {
    const near = yield* road(viewer), at = yield* x
    if (!near({ x: at, y: 0 }, known)) return null
    return { slot, x: at, ...(viewer.is(id) ? { secret: `${id}-only`, ready } : { secret: null, ready: null }) }
  }))
] as const
const projection = (options: Replica.ProjectOptions = {}) => listing.project(TrackGame, shown, options)
const setup = (options?: Replica.ProjectOptions) => projection(options).bind()

const session = Effect.runSync(Effect.scoped(Session.run(TrackGame, { people: 2 })))
/** A commit at any tick with the cars wherever the test wants them. */
function state(tick: number, first = tick, second = 0, ready: readonly [number, number] = [0, 0]) {
  script = { x: [first, second], ready: [...ready] }
  Effect.runSync(session.tick())
  return { ...session.confirmed, tick }
}
const initial = state(0)
const decoder = (history = 32) => Replica.receiver(listing, { player: "0", match, history })
const failure = (reason: Replica.Failure["reason"]) => (e: unknown) => e instanceof Replica.Failure && e.reason === reason
/** The cars that a receiver knows, each by its slot. */
const cars = ({ latest }: Replica.Receiver<typeof listing.nodes>) => latest!.nodes.flatMap(node => node.type === "Car" ? [node.data] : [])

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

it("each connection sees only the nodes and fields made for it, including on the first snapshot", () => {
  const plan = setup(), commit = state(0, 9)
  for (const player of ["0", "1", null]) {
    const publisher = plan.open(match, player)
    const client = Replica.receiver(listing, { player })
    const packet = publisher.snapshot(commit)!
    assert.doesNotMatch(packet, /server-only|hidden|CarRules|Track|checkpoint|seed|commands|sample|previous/)
    assert.doesNotMatch(packet, player === null ? /-only/ : player === "0" ? /1-only/ : /0-only/)
    assert.equal(client.receive(packet)._tag, "Full")
    assert.deepEqual(cars(client), player === null
      ? [{ slot: 0, x: 9, secret: null, ready: null }, { slot: 1, x: 0, secret: null, ready: null }]
      : [{ slot: Number(player), x: player === "0" ? 9 : 0, secret: `${player}-only`, ready: 0 }])
    // Only the viewer's own branch is told apart, and a node is below the nearest one that is shown.
    assert.deepEqual(client.latest!.nodes.map(({ id, type, above, mine }) => [id, type, above, mine]),
      player === null ? [[1, "Cup", null, false], [2, "Car", 1, false], [3, "Car", 1, false]] : [[1, "Cup", null, false], [2, "Car", 1, true]])
    assert.ok(Object.isFrozen(client.latest!.nodes[0]!.data))
  }
})

it("a player is told which nodes are theirs, and not whose the others are", () => {
  const plan = setup(), commit = state(0, 2, 1)
  const cars = (player: string | null) => (JSON.parse(plan.open(match, player).snapshot(commit)!).add as readonly unknown[][]).slice(1)
    .map(([, , , mine, fields]) => [(fields as { readonly slot: number }).slot, mine])
  assert.deepEqual([cars("0"), cars("1"), cars(null)], [[[0, true], [1, false]], [[0, false], [1, true]], [[0, false], [1, false]]])
})

it("null hides a node with all below it", () => {
  const plan = listing.project(TrackGame, [
    Replica.implement(Cup, Track, (_, viewer) => viewer.player ? { name: "cup" } : null), shown[1]
  ]).bind()
  const nodes = (player: string | null) => JSON.parse(plan.open(match, player).snapshot(initial)!).add
  assert.deepEqual(nodes(null), [])
  assert.equal(nodes("0").length, 3)
})

it("ACK-relative deltas recover skipped packets and omit unchanged nodes and fields", () => {
  const publisher = setup().open(match, "0")
  const client = decoder()
  const first = client.receive(publisher.snapshot(initial)!)
  const [cup, , other] = client.latest!.nodes
  publisher.control(first.reply)
  const skipped = publisher.snapshot(state(1, 1, 1))!
  const packet = publisher.snapshot(state(2, 2, 1))!
  const body = JSON.parse(packet)
  assert.deepEqual(body.put, [[2, { x: 2 }], [3, { x: 1 }]])
  assert.deepEqual([body.base, body.add, body.remove], [0, [], []])
  const accepted = client.receive(packet)
  assert.equal(accepted._tag, "Delta")
  assert.strictEqual(client.latest!.nodes[0], cup)
  assert.notStrictEqual(client.latest!.nodes[2], other)
  assert.equal(client.receive(skipped)._tag, "Stale")
  publisher.control(accepted.reply)
  publisher.control(first.reply)
  const changes = publisher.snapshot(state(3, 3, 1, [17, 4096]))!
  assert.equal(JSON.parse(changes).base, 2)
  // What the other driver alone may know has changed too, and nothing says so.
  assert.deepEqual(JSON.parse(changes).put, [[2, { x: 3, ready: 17 }]])
  assert.doesNotMatch(changes, /4096/)
  client.receive(changes)
  assert.equal(cars(client)[0]!.ready, 17)
})

it("a node that leaves and returns is another one to its viewer", () => {
  const publisher = setup().open(match, "0"), client = decoder()
  const send = (tick: number, x: number) => {
    const packet = publisher.snapshot(state(tick, 0, x))!
    publisher.control(client.receive(packet).reply)
    return JSON.parse(packet)
  }
  send(0, 3)
  // It was near, so it stays until it is further than it had to come.
  assert.deepEqual(send(1, 5).remove, [])
  const { add, put, remove } = send(2, 7)
  assert.deepEqual([add, put, remove], [[], [], [3]])
  assert.deepEqual(send(3, 5).add, [])
  assert.deepEqual(send(4, 4).add, [[4, "Car", 1, false, { slot: 1, x: 4, secret: null, ready: null }]])
  assert.deepEqual(cars(client).map(({ slot }) => slot), [0, 1])
})

it("missing baselines request a full view without partial application or reviving old acknowledgements", () => {
  const pub = setup().open(match, "0"), client = decoder(1)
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
  const pub = setup({ every: 2, keyframeEvery: 6, history: 2 }).open(match, "0"), client = decoder()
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
  const pub = setup().open(match, "0"), client = decoder()
  const first = pub.snapshot(initial)!, full = JSON.parse(first)
  for (const patch of [{ version: 1 }, { name: "other" }, { player: "1" }, { match: "other" }, { slot: undefined }]) {
    assert.throws(() => client.receive(JSON.stringify({ ...full, ...patch })), failure("protocol"))
  }
  assert.throws(() => Replica.receiver(listing, { player: null }).receive(JSON.stringify({ ...full, player: null })),
    failure("protocol"))
  const ack = client.receive(first).reply
  pub.control(ack)
  assert.throws(() => setup().open(match, "0").control(ack), failure("protocol"))
  assert.throws(() => pub.control(JSON.stringify({ ...JSON.parse(ack), tick: 3 })), failure("protocol"))
  assert.throws(() => pub.control(JSON.stringify({ ...JSON.parse(ack), player: "1" })), failure("malformed"))
  const next = pub.snapshot(state(1))!, delta = JSON.parse(next), before = client.latest
  const fields = { slot: 1, x: 1, secret: null, ready: null }
  for (const patch of [{ put: [...delta.put, ...delta.put] }, { remove: [2] }, { extra: 0 }, { remove: [9] },
    // The cars are below the cup, so it cannot go alone.
    { put: [], remove: [1] }, { put: [[9, { x: 1 }]] }, { put: [[2, { x: "bad" }]] }, { put: [[2, { x: 1, hidden: 1 }]] },
    { add: [[3, "Car", 1, false, fields]] }, { add: [[9, "Track", 1, false, {}]] }, { add: [[9, "Car", 8, false, fields]] },
    { add: [[9, "Car", 9, false, fields]] }, { add: [[9, "Car", 1, false, { slot: 1 }]] }]) {
    assert.throws(() => client.receive(JSON.stringify({ ...delta, ...patch })), failure("malformed"))
    assert.strictEqual(client.latest, before)
  }
  assert.throws(() => client.receive(setup().open(match, "0").snapshot(state(3))!), failure("protocol"))
  assert.throws(() => client.receive("["), failure("malformed"))
  assert.equal(client.receive(next)._tag, "Delta")
})

it("an answer that is not the contract's is refused before publication, and so is a packet that is too big", () => {
  const publish = (name: unknown) => () => listing.project(TrackGame, [Replica.implement(Cup, Track, () => name as never), shown[1]])
    .bind().open(match, null).snapshot(initial)
  for (const answer of [{}, { name: 1 }, { name: undefined }, { name: "cup", leak: "unexpected" }, { name: Effect.succeed(1) }]) {
    assert.throws(publish(answer), failure("projection"))
  }
  assert.doesNotThrow(publish({ name: Effect.succeed("cup") }))
  assert.doesNotThrow(publish(Effect.succeed({ name: Effect.succeed("cup") })))
  assert.throws(publish(Effect.succeed({ name: "cup", leak: "unexpected" })), failure("projection"))
  assert.throws(() => setup({ maxNodes: 1 }).open(match, null).snapshot(initial), failure("limit"))
  assert.throws(() => setup({ maxPacketBytes: 5 }).open(match, null).snapshot(initial), failure("limit"))
  const packet = setup().open(match, "0").snapshot(initial)!
  assert.throws(() => Replica.receiver(listing, { player: "0", maxNodes: 1 }).receive(packet), failure("limit"))
  assert.throws(() => Replica.receiver(listing, { player: "0", maxPacketBytes: packet.length - 1 }).receive(packet),
    failure("limit"))
})

it("every contract is implemented, and no class is shown in two ways", () => {
  const project = (...all: readonly unknown[]) => () => listing.project(TrackGame, all as never)
  class Other extends Node.Contract<Other>()("Other", { x: Schema.Int }) {}
  class Bare extends Node.Contract<Bare, { readonly x: number }>()("Bare") {}
  assert.throws(project(shown[0]), /race lists Car, and nothing implements it/)
  assert.throws(project(...shown, Replica.implement(Other, CarRules, () => null)), /race does not list Other/)
  assert.throws(project(...shown, Replica.implement(Cup, CarRules, () => null)), /race shows CarRules in two ways/)
  assert.throws(() => Replica.define({ name: "race", version: 1, nodes: [Bare as never] }), /Bare has no fields/)
  assert.throws(() => Replica.define({ name: "race", version: 1, nodes: [Cup, Cup] }), /race lists two contracts named Cup/)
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
const open = (replication?: ReturnType<typeof projection>) =>
  openHost(many(TrackGame, { room: match, seats: 2 }), { confirmationDelay: 1, ...(replication && { shows: replication }) })

it.live("a view that cannot be made closes that peer alone and never falls back to the checkpoint", () =>
  Effect.gen(function*() {
      const host = yield* open(listing.project(TrackGame, [Replica.implement(Cup, Track, Effect.fnUntraced(function*({ age }, { player }) {
      if (player && (player.slot === 1 || (yield* age) > 2)) throw new Error("projection")
      return { name: "cup" }
    })), shown[1]]))
    const one = yield* connect(host, "1"), zero = yield* connect(host, "0"), watcher = yield* connect(host, null)
    for (let i = 0; i < 2; i++) yield* host.advance()
    assert.equal((yield* Effect.flip(viewOf(one))).reason, "closed")
    assert.equal(JSON.parse(yield* viewOf(zero))._tag, "Full")
    for (let i = 0; i < 2; i++) yield* host.advance()
    assert.deepEqual(host.peers.map(({ player }) => player), [null])
    const packets = [yield* viewOf(watcher), yield* viewOf(watcher), yield* viewOf(watcher)]
    // With both players gone the host waits for nobody, so it settles two ticks at once and shows the newer one.
    assert.deepEqual(packets.map(packet => JSON.parse(packet).tick), [1, 2, 4])
    assert.doesNotMatch(packets.join(""), /checkpoint|seed|-only/)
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
  const client = Replica.receiver(listing, { player: "0" })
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
