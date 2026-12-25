import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Cause, Effect, Exit, Fiber, Logger, Schema } from "effect"
import { vi } from "vitest"
import { Input, Message, Player, Scene, Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Boat, RaceLogic, Sail } from "./fixtures/harbor/index.ts"

/** One tick on each side: the client submits, the host confirms it, and the client reads the commit back. */
const race = <E, R>(client: SessionHost.Client<E, R>, server: SessionHost.Host<E, R>, ticks: number) =>
  Effect.gen(function*() {
    for (let at = 0; at < ticks; at++) {
      const before = server.session.confirmed.tick
      yield* client.tick()
      // The host confirms as soon as the frame arrives, which takes a turn of the transport.
      for (let tries = 0; tries < 100 && server.session.confirmed.tick === before; tries++) {
        yield* Effect.sleep("1 millis")
        yield* server.advance()
      }
      // A client holds a bounded prediction, so it takes each commit as it lands instead of running away.
      yield* client.settle
    }
    for (let tries = 0; tries < 100 && client.session.confirmed.tick < server.session.confirmed.tick; tries++) {
      yield* Effect.sleep("1 millis")
      yield* client.settle
    }
  })

it.live("serves a kernel session and joins a client that converges on the authority's commits", () =>
  Effect.gen(function*() {
    const plan = Session.online(RaceLogic, { room: "harbor", seats: 1, props: { laps: 1 } })
    const server = yield* SessionHost.host(plan, { match: "harbor", signature: "harbor/1", checkpointInterval: 5 })
    const [link, remote] = yield* Transport.pair()
    yield* server.serve("0", remote)
    const client = yield* SessionHost.join(RaceLogic, link, {
      match: "harbor", signature: "harbor/1", player: "0"
    })
    assert.equal(client.session.confirmed.tick, 0)
    assert.equal(client.session.program.name, "Race")

    yield* race(client, server, 20)
    assert.equal(server.session.confirmed.tick, 20)
    assert.equal(client.session.confirmed.tick, 20)
    assert.deepEqual(client.session.confirmed, server.session.confirmed)
    assert.equal(server.peers.length, 1)
    assert.ok(server.peers[0]!.received >= 20)

    // A press made on the client's session leaves with its next frame. The countdown holds back every control of
    // `Sail`, so the race has to be on for the boat to hear it.
    yield* race(client, server, 160)
    client.session.press("0", Sail.Boost)
    yield* race(client, server, 5)
    const sent = server.session.line.confirmedInputs.filter(input => input.frames["0"]?.actions[Sail.Boost.id])
    assert.equal(sent.length, 1)
    assert.equal(Session.at(client.session.confirmed).model(Boat, Player.Id.make("0"))?.boost, 40)
    assert.deepEqual(client.session.confirmed, server.session.confirmed)
  }))

it.live("a spectator receives commits and submits nothing", () =>
  Effect.gen(function*() {
    const plan = Session.online(RaceLogic, { room: "harbor", seats: 1, props: { laps: 1 } })
    const server = yield* SessionHost.host(plan, { match: "harbor", signature: "harbor/1" })
    const [link, remote] = yield* Transport.pair()
    yield* server.serve(null, remote)
    const watcher = yield* SessionHost.join(RaceLogic, link, {
      match: "harbor", signature: "harbor/1", player: null
    })
    // The authority plays the only seat itself, so nothing waits on the spectator.
    for (let at = 0; at < 5; at++) yield* server.advance({ "0": Input.neutral })
    for (let tries = 0; tries < 100 && watcher.session.confirmed.tick < 5; tries++) {
      yield* Effect.sleep("1 millis")
      yield* watcher.settle
    }
    assert.equal(watcher.session.confirmed.tick, 5)
    assert.deepEqual(watcher.session.confirmed, server.session.confirmed)
    assert.equal(server.peers[0]!.received, 0)
  }))

/** Host a scene, let one client join it and play a few ticks. Answers with the props of each. */
const shared = (match: Session.Child<Scene.AnyLogic>, joined = (_host: Session.Running) => {}) => Effect.gen(function*() {
  const server = yield* SessionHost.host(match, { match: "vault", signature: "vault/1", checkpointInterval: 1 })
  const [link, remote] = yield* Transport.pair()
  yield* server.serve("0", remote)
  const client = yield* SessionHost.join(match.logic, link, { match: "vault", signature: "vault/1", player: "0" })
  joined(server.session)
  yield* race(client, server, 5)
  assert.equal(client.session.confirmed.tick, 5)
  assert.deepEqual(client.session.confirmed, server.session.confirmed)
  return { client: client.session.plan.props, host: server.session.plan.props, session: client.session }
})

it.live("a client has the bigint and the Infinity its host has in its props", () => Effect.gen(function*() {
  const Vault = Scene.simulation({
    name: "Vault",
    model: Schema.Struct({ coins: Schema.String, full: Schema.Boolean }),
    props: Schema.Struct({ rate: Schema.BigInt, space: Schema.Number })
  })
  const VaultLogic = Vault.logic({
    init: () => ({ coins: "0", full: false }),
    step: $ => {
      const coins = BigInt($.model.coins) + $.props.rate
      return $.set({ coins: String(coins), full: Number(coins) >= $.props.space })
    }
  })
  const props = { rate: 3n, space: Infinity }
  const { client, host, session } = yield* shared(Session.online(VaultLogic, { room: "vault", seats: 1, props }))
  assert.deepEqual(host, props)
  assert.deepEqual(client, props)
  assert.deepEqual(Session.at(session.confirmed).model(Vault), { coins: "15", full: false })
}))

it.live("a client has an Infinity in its props where its scene would take the null of plain JSON", () =>
  Effect.gen(function*() {
    const Gate = Scene.simulation({
      name: "Gate", props: Schema.Struct({ limit: Schema.optional(Schema.NullOr(Schema.Number)) })
    })
    const GateLogic = Gate.logic({})
    for (const limit of [Infinity, null, 2, undefined]) {
      const { client } = yield* shared(Session.online(GateLogic, { room: "vault", seats: 1, props: { limit } }))
      assert.deepEqual(client, limit === undefined ? {} : { limit })
    }
  }))

it.live("a client starts from the bigint and the Infinity in the model of its host", () => Effect.gen(function*() {
  const Purse = Scene.simulation({
    name: "Purse", model: Schema.Struct({ coins: Schema.BigInt, space: Schema.NullOr(Schema.Number) })
  })
  const PurseLogic = Purse.logic({
    init: () => ({ coins: 10n, space: Infinity }), step: $ => $.evolve({ coins: coins => coins + 1n })
  })
  const { session } = yield* shared(Session.online(PurseLogic, { room: "vault", seats: 1 }))
  assert.deepEqual(Session.at(session.confirmed).model(Purse), { coins: 15n, space: Infinity })
}))

it.live("a client hears what the authority sends as the host does, whatever its schema makes of it", () =>
  Effect.gen(function*() {
    const Prize = Schema.Struct({ coins: Schema.BigInt, limit: Schema.NullOr(Schema.Number), lap: Schema.NumberFromString })
    class Won extends Message.authority("Won", { prize: Prize }) {
      /** A field of the class and not of the message. It stays on the machine that made it. */
      readonly shown = false
    }
    const Podium = Scene.simulation({
      name: "Podium", accepts: [Won], model: Schema.Struct({ prizes: Schema.Array(Prize) })
    })
    const PodiumLogic = Podium.logic({
      init: () => ({ prizes: [] }), on: { Won: ($, { prize }) => $.evolve({ prizes: prizes => [...prizes, prize] }) }
    })
    const prizes = [{ coins: 3n, limit: Infinity, lap: 1 }, { coins: 4n, limit: null, lap: 2 }]
    const { session } = yield* shared(Session.online(PodiumLogic, { room: "vault", seats: 1 }), host => {
      for (const prize of prizes) host.submit(Podium, new Won({ prize }))
    })
    assert.deepEqual(Session.at(session.confirmed).model(Podium), { prizes })
  }))

const Stick = Input.actions("Stick", { Move: Input.axis([Input.keys("KeyA", "KeyD")]) })
const Car = Scene.simulation({
  name: "Car", key: Player.Id, input: Stick, model: Schema.Struct({ x: Schema.Finite })
})
const CarLogic = Car.logic({ init: () => ({ x: 0 }), step: $ => $.evolve({ x: x => x + $.input.Move }) })
const Track = Scene.simulation({ name: "Track" })
const TrackLogic = Track.logic({
  children: ({ players }) => ({ cars: players.map(key => Scene.child(CarLogic, { key })) })
})
const stick = (move: number): Input.Frame => ({ actions: { [Stick.Move.id]: move }, groups: [], messages: [] })

/** One car whose player pushes the stick in tick 1 and then says nothing, twenty ticks into the match. */
const pushed = Effect.gen(function*() {
  const server = yield* SessionHost.host(Session.online(TrackLogic, { room: "track", seats: 1 }), {
    match: "track", signature: "track/1"
  })
  const [link, remote] = yield* Transport.pair()
  yield* server.serve("0", remote)
  const send = (tick: number, move: number) => link.send(server.wire.input("track", "0", tick, stick(move)))
  const advance = (ticks: number) => Effect.repeat(server.advance(), { times: ticks - 1 })
  const x = () => Session.at(server.session.confirmed).model(Car, Player.Id.make("0"))!.x
  yield* send(1, 1)
  yield* advance(20)
  assert.ok(server.session.confirmed.tick >= 10)
  return { advance, send, server, x }
})

it.live("a stick let go in a frame that comes too late stops the car", () => Effect.gen(function*() {
  const { advance, send, server, x } = yield* pushed
  const open = server.session.confirmed.tick
  yield* send(10, 0)
  yield* advance(20)
  assert.equal(x(), open)
}))

it.live("late frames that arrive out of order leave the newest one in charge", () => Effect.gen(function*() {
  const { advance, send, server, x } = yield* pushed
  const open = server.session.confirmed.tick
  yield* send(10, 0)
  yield* send(9, 1)
  yield* advance(20)
  assert.equal(x(), open)
}))

it.live("a frame in time counts from its own tick, whatever a late one held", () => Effect.gen(function*() {
  const { advance, send, server, x } = yield* pushed
  const open = server.session.confirmed.tick
  yield* send(10, 0)
  yield* send(open + 4, -1)
  yield* advance(20)
  assert.equal(x(), open - (server.session.confirmed.tick - open - 3))
}))

const Broken = Scene.simulation({ name: "Broken" })
const BrokenLogic = Broken.logic({
  step: $ => {
    if ($.tick === 10) throw new Error("the tenth tick is wrong")
    return $
  }
})

it.live("a match whose rule throws says so and lets its players go", () => Effect.gen(function*() {
  const logged: string[] = []
  const logger = Logger.make(({ cause, message }) => { logged.push(`${String(message)} ${Cause.pretty(cause)}`) })
  const server = yield* SessionHost.host(Session.online(BrokenLogic, { room: "broken", seats: 1 }), {
    match: "broken", signature: "broken/1", dt: 1 / 200
  })
  const seat = yield* server.admit()
  const [link, remote] = yield* Transport.pair()
  yield* seat.serve(remote)
  // This is how the guide runs the clock, which leaves the failure in a fiber nobody looks at.
  const clock = yield* Effect.forkScoped(Effect.orDie(SessionHost.pace(server)).pipe(Effect.provide(Logger.layer([logger]))))

  const told = yield* Effect.exit(Effect.timeout(Effect.forever(link.receive), "3 seconds"))
  assert.ok(Exit.isFailure(told))
  assert.equal((Cause.squash(told.cause) as { readonly _tag?: string })._tag, "TransportFailure")
  assert.equal(server.peers.some(peer => peer.live), false)
  yield* Fiber.await(clock)
  assert.equal(logged.length, 1)
  assert.match(logged[0]!, /broken/)
  assert.match(logged[0]!, /the tenth tick is wrong/)

  // Whoever comes back finds a closed door instead of a match that stands still.
  const [late, door] = yield* Transport.pair()
  assert.ok(Exit.isFailure(yield* Effect.exit(seat.serve(door))))
  assert.ok(Exit.isFailure(yield* Effect.exit(late.receive)))
}))

it.live("a match keeps ticking when the system clock is set back", () => Effect.gen(function*() {
  const server = yield* SessionHost.host(Session.online(TrackLogic, { room: "clock", seats: 1 }), {
    match: "clock", signature: "clock/1", dt: 1 / 200
  })
  const reach = (tick: number) => Effect.gen(function*() {
    while (server.session.confirmed.tick < tick) yield* Effect.sleep("1 millis")
  })
  const setBack = Effect.gen(function*() {
    yield* reach(10)
    const real = Date.now
    const now = vi.spyOn(Date, "now").mockImplementation(() => real() - 5000)
    yield* Effect.addFinalizer(() => Effect.sync(() => now.mockRestore()))
    yield* reach(server.session.confirmed.tick + 20)
  })
  // `pace` returns only by failing, so a match that ends here fails the test with its cause.
  yield* Effect.raceFirst(SessionHost.pace(server), Effect.timeout(setBack, "5 seconds"))
}))
