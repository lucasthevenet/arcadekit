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
  slot: Schema.Int, x: Schema.Finite, secret: Replica.owner(Schema.String), ready: Replica.owner(Schema.Int)
}) {}
const listing = Replica.define({ name: "race", version: 2, nodes: [Cup, Car] })
const listed = (options: Partial<Replica.Listing>) => Replica.define({ ...listing, ...options })

const road = Replica.perViewer(Effect.fnUntraced(function*({ player }) {
  for (const car of yield* Node.all(Car)) {
    if ((yield* car.slot) === player?.slot) return Interest.radius({ x: yield* car.x, y: 0 }, { enter: 4, exit: 6 })
  }
  return () => true
}))
/** How often the rules of each car were asked for where it is, and for its secret. */
const asked = { x: [0, 0], secret: [0, 0] }
const counted = <A>(all: number[], slot: number, ask: Effect.Effect<A>) => Effect.suspend(() => (all[slot]!++, ask))
const CarRules = Node.implement(Car, {
  make: Effect.gen(function*() {
    const { id, slot } = yield* Player.Me, x = yield* Node.state(0), ready = yield* Node.state(0)
    yield* Node.process(Effect.suspend(() => Effect.andThen(x.set(script.x[slot]!), ready.set(script.ready[slot]!))))
    yield* Replica.visibleTo(Effect.fnUntraced(function*(viewer, known) {
      const near = yield* road(viewer)
      return near({ x: yield* x.get, y: 0 }, known)
    }))
    return {
      slot: Effect.succeed(slot), x: counted(asked.x, slot, x.get), secret: counted(asked.secret, slot, Effect.succeed(`${id}-only`)),
      ready: ready.get, hidden: Effect.succeed("server-only")
    }
  })
})
/** What a test has the cup say, and whom it is shown to. */
interface Changed {
  readonly name?: unknown
  readonly rule?: (viewer: Replica.Viewer, age: number) => boolean
}
const game = ({ name = Effect.succeed("cup"), rule }: Changed = {}) => Node.simulation(Node.implement(Cup, {
  make: Effect.gen(function*() {
    const age = yield* Node.state(0)
    yield* Player.each("Cars", CarRules)
    yield* Node.process(age.update(n => n + 1))
    if (rule) yield* Replica.visibleTo(viewer => Effect.map(age.get, age => rule(viewer, age)))
    return { name: name as Effect.Effect<string>, age: age.get }
  })
}), { players: 2 })
const TrackGame = game()
const publish = (player: string | null, options: Partial<Replica.Listing> = {}) => Replica.publisher(listed(options), { player, match })

const play = (of: ReturnType<typeof game>) => Effect.runSync(Effect.scoped(Session.run(of, { people: 2 })))
const session = play(TrackGame)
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

/** What a page has of the secrets of somebody else. */
const nothing = { secret: Option.none(), ready: Option.none() }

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
  const commit = state(0, 9)
  for (const player of ["0", "1", null]) {
    const publisher = publish(player)
    const client = Replica.receiver(listing, { player })
    const packet = publisher.snapshot(commit)!
    assert.doesNotMatch(packet, /server-only|hidden|age|checkpoint|seed|commands|sample|previous/)
    assert.doesNotMatch(packet, player === null ? /-only/ : player === "0" ? /1-only/ : /0-only/)
    assert.equal(client.receive(packet)._tag, "Full")
    assert.deepEqual(cars(client), player === null
      ? [{ slot: 0, x: 9, ...nothing }, { slot: 1, x: 0, ...nothing }]
      : [{ slot: Number(player), x: player === "0" ? 9 : 0, secret: Option.some(`${player}-only`), ready: Option.some(0) }])
    // Only the viewer's own branch is told apart, and a node is below the nearest one that is shown.
    assert.deepEqual(client.latest!.nodes.map(({ id, type, above, mine }) => [id, type, above, mine]),
      player === null ? [[1, "Cup", null, false], [2, "Car", 1, false], [3, "Car", 1, false]] : [[1, "Cup", null, false], [2, "Car", 1, true]])
    assert.ok(Object.isFrozen(client.latest!.nodes[0]!.data))
  }
})

it("a player is told which nodes are theirs, and not whose the others are", () => {
  const commit = state(0, 2, 1)
  const cars = (player: string | null) => (JSON.parse(publish(player).snapshot(commit)!).add as readonly unknown[][]).slice(1)
    .map(([, , , mine, fields]) => [(fields as { readonly slot: number }).slot, mine])
  assert.deepEqual([cars("0"), cars("1"), cars(null)], [[[0, true], [1, false]], [[0, false], [1, true]], [[0, false], [1, false]]])
})

it("a field for its owner is not even named to anybody else", () => {
  const commit = state(0, 2, 1)
  const named = (player: string | null) => (JSON.parse(publish(player).snapshot(commit)!).add as readonly unknown[][]).slice(1)
    .map(([, , , , fields]) => Object.keys(fields as object))
  const open = ["slot", "x"], all = [...open, "secret", "ready"]
  assert.deepEqual([named("0"), named("1"), named(null)], [[all, open], [open, all], [open, open]])
})

it("a node that somebody may not see is hidden with all below it", () => {
  const match = play(game({ rule: ({ player }) => player !== null }))
  Effect.runSync(match.tick())
  const nodes = (player: string | null) => JSON.parse(publish(player).snapshot(match.confirmed)!).add
  assert.deepEqual(nodes(null), [])
  assert.equal(nodes("0").length, 3)
})

it("everybody's publishers read a commit once between them, and a secret only for its owner", () => {
  const all = ["0", "1", null, null].map(player => publish(player))
  // They have the listing in common, and that is what they share the work by.
  const shared = ["0", "1", null, null].map(player => Replica.publisher(listing, { player, match }))
  const spectators = [null, null].map(player => Replica.publisher(listing, { player, match }))
  const count = (publishers: typeof all, commit: ReturnType<typeof state>) => {
    asked.x.fill(0)
    asked.secret.fill(0)
    for (const publisher of publishers) publisher.snapshot(commit)
    return [...asked.secret]
  }
  assert.deepEqual(count(spectators, state(0, 2, 1)), [0, 0])
  assert.deepEqual(count(shared, state(1, 2, 1)), [1, 1])
  // Once to be read for everybody and once more with the secrets, besides what the rules of visibility ask for.
  const sharing = [...asked.x]
  count(all, state(2, 2, 1))
  assert.ok(sharing[0]! < asked.x[0]!)
})

it("ACK-relative deltas recover skipped packets and omit unchanged nodes and fields", () => {
  const publisher = publish("0")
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
  assert.deepEqual(cars(client)[0]!.ready, Option.some(17))
})

it("a node that leaves and returns is another one to its viewer", () => {
  const publisher = publish("0"), client = decoder()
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
  assert.deepEqual(send(4, 4).add, [[4, "Car", 1, false, { slot: 1, x: 4 }]])
  assert.deepEqual(cars(client).map(({ slot }) => slot), [0, 1])
})

it("missing baselines request a full view without partial application or reviving old acknowledgements", () => {
  const pub = publish("0"), client = decoder(1)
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
  const pub = publish("0", { every: 2, keyframeEvery: 6, history: 2 }), client = decoder()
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
  assert.throws(() => publish("0", { every: 0 }), RangeError)
})

it("cross-session, forged or malformed messages cannot mutate a view or select a different audience", () => {
  const pub = publish("0"), client = decoder()
  const first = pub.snapshot(initial)!, full = JSON.parse(first)
  for (const patch of [{ version: 1 }, { name: "other" }, { player: "1" }, { match: "other" }, { slot: undefined }]) {
    assert.throws(() => client.receive(JSON.stringify({ ...full, ...patch })), failure("protocol"))
  }
  assert.throws(() => Replica.receiver(listing, { player: null }).receive(JSON.stringify({ ...full, player: null })),
    failure("protocol"))
  const ack = client.receive(first).reply
  pub.control(ack)
  assert.throws(() => publish("0").control(ack), failure("protocol"))
  assert.throws(() => pub.control(JSON.stringify({ ...JSON.parse(ack), tick: 3 })), failure("protocol"))
  assert.throws(() => pub.control(JSON.stringify({ ...JSON.parse(ack), player: "1" })), failure("malformed"))
  const next = pub.snapshot(state(1))!, delta = JSON.parse(next), before = client.latest
  const fields = { slot: 1, x: 1 }
  for (const patch of [{ put: [...delta.put, ...delta.put] }, { remove: [2] }, { extra: 0 }, { remove: [9] },
    // The cars are below the cup, so it cannot go alone.
    { put: [], remove: [1] }, { put: [[9, { x: 1 }]] }, { put: [[2, { x: "bad" }]] }, { put: [[2, { x: 1, hidden: 1 }]] },
    { add: [[3, "Car", 1, false, fields]] }, { add: [[9, "Track", 1, false, {}]] }, { add: [[9, "Car", 8, false, fields]] },
    { add: [[9, "Car", 9, false, fields]] }, { add: [[9, "Car", 1, false, { slot: 1 }]] },
    // Somebody else's secret has no place in a packet, and of this player's own car nothing may be missing.
    { add: [[9, "Car", 1, false, { ...fields, ready: 1 }]] }, { add: [[9, "Car", 1, false, { ...fields, secret: "1-only", ready: 1 }]] },
    { put: [[3, { ready: 1 }]] }, { add: [[9, "Car", 1, true, fields]] }]) {
    assert.throws(() => client.receive(JSON.stringify({ ...delta, ...patch })), failure("malformed"))
    assert.strictEqual(client.latest, before)
  }
  assert.throws(() => client.receive(publish("0").snapshot(state(3))!), failure("protocol"))
  assert.throws(() => client.receive("["), failure("malformed"))
  assert.equal(client.receive(next)._tag, "Delta")
})

it("an answer that is not the contract's is refused before publication, and so is a packet that is too big", () => {
  const first = (name: unknown) => () => {
    const match = play(game({ name }))
    return publish(null).snapshot(match.confirmed)
  }
  for (const answer of ["cup", null]) {
    assert.throws(first(answer), e => failure("projection")(e) && /Cup offers no Effect for its field name/.test(String((e as Replica.Failure).cause)))
  }
  for (const answer of [Effect.succeed(1), Effect.succeed(undefined), Effect.succeed(Effect.succeed("cup"))]) {
    assert.throws(first(answer), failure("projection"))
  }
  assert.doesNotThrow(first(Effect.sync(() => "cup")))
  assert.throws(() => publish(null, { maxNodes: 1 }).snapshot(initial), failure("limit"))
  assert.throws(() => publish(null, { maxPacketBytes: 5 }).snapshot(initial), failure("limit"))
  const packet = publish("0").snapshot(initial)!
  assert.throws(() => Replica.receiver(listing, { player: "0", maxNodes: 1 }).receive(packet), failure("limit"))
  assert.throws(() => Replica.receiver(listing, { player: "0", maxPacketBytes: packet.length - 1 }).receive(packet),
    failure("limit"))
  // Both ends have the listing, so both keep to its limits.
  assert.throws(() => Replica.receiver(listed({ maxNodes: 1 }), { player: "0" }).receive(packet), failure("limit"))
})

it("a listing has contracts with fields, each of them once, and the game implements those", () => {
  class Bare extends Node.Contract<Bare, { readonly x: number }>()("Bare") {}
  assert.throws(() => Replica.define({ name: "race", version: 1, nodes: [Bare as never] }), /Bare has no fields/)
  assert.throws(() => Replica.define({ name: "race", version: 1, nodes: [Cup, Cup] }), /race lists two contracts named Cup/)
  class Impostor extends Node.Service<Impostor>()("Car", { make: Effect.succeed({ slot: Effect.succeed(0) }) }) {}
  const match = Effect.runSync(Effect.scoped(Session.run(Node.simulation(Impostor))))
  const said = (e: unknown) => failure("projection")(e) &&
    /The game has a Car that does not implement the listed contract\. Make it with Node\.implement\(Car, …\)/.test(String((e as Replica.Failure).cause))
  assert.throws(() => publish(null).snapshot(match.confirmed), said)
})

it("a node says once whom it is visible to", () => {
  const Twice = Node.implement(Cup, {
    make: Effect.as(Effect.andThen(Replica.visibleTo(() => true), Replica.visibleTo(() => true)), { name: Effect.succeed("cup") })
  })
  assert.throws(() => Effect.runSync(Effect.scoped(Session.run(Node.simulation(Twice)))), /Cup says twice to whom it is visible/)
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
const open = (shows?: typeof listing, of = TrackGame) =>
  openHost(many(of, { room: match, seats: 2 }), { confirmationDelay: 1, ...(shows && { shows }) })

it.live("a view that cannot be made closes that peer alone and never falls back to the checkpoint", () =>
  Effect.gen(function*() {
    const host = yield* open(listing, game({
      rule({ player }, age) {
        if (player && (player.slot === 1 || age > 2)) throw new Error("no view")
        return true
      }
    }))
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
  const host = yield* open(listing)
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
