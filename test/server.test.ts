import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Cause, Effect, Exit, Fiber, Logger, Schema } from "effect"
import { vi } from "vitest"
import { Input, Message, Node, type Player, Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import type { Shape } from "../packages/arcadekit/src/internal/kernel/game.js"
import { RaceGame, Sail } from "./fixtures/harbor/index.ts"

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

/** Both have confirmed the same tick, and everything in the game is the same there. */
const together = (client: SessionHost.Client, server: SessionHost.Host) =>
  assert.equal(client.session.checkpoint(), server.session.checkpoint())

it.live("serves a kernel session and joins a client that converges on the authority's commits", () =>
  Effect.gen(function*() {
    const plan = Session.online(RaceGame, { room: "harbor", seats: 1, props: { laps: 1 } })
    const server = yield* SessionHost.host(plan, { match: "harbor", signature: "harbor/1", checkpointInterval: 5 })
    const [link, remote] = yield* Transport.pair()
    yield* server.serve("0", remote)
    const client = yield* SessionHost.join(RaceGame, link, {
      match: "harbor", signature: "harbor/1", player: "0"
    })
    assert.equal(client.session.confirmed.tick, 0)
    assert.equal(client.session.program.name, "Race")

    yield* race(client, server, 20)
    assert.equal(server.session.confirmed.tick, 20)
    assert.equal(client.session.confirmed.tick, 20)
    together(client, server)
    assert.equal(server.peers.length, 1)
    assert.ok(server.peers[0]!.received >= 20)

    // A press made on the client's session leaves with its next frame. The countdown holds back every control of
    // `Sail`, so the race has to be on for the boat to hear it.
    yield* race(client, server, 160)
    client.session.press("0", Sail.Boost)
    yield* race(client, server, 5)
    const sent = server.session.line.confirmedInputs.filter(input => input.frames["0"]?.actions[Sail.Boost.id])
    assert.equal(sent.length, 1)
    // Three quarters of a second of boost are 45 ticks, and four have passed since the tick of the press.
    assert.equal(client.session.confirmed.game.read(race => race.fleet)[0]?.boost, 41 / 60)
    together(client, server)
  }))

it.live("a spectator receives commits and submits nothing", () =>
  Effect.gen(function*() {
    const plan = Session.online(RaceGame, { room: "harbor", seats: 1, props: { laps: 1 } })
    const server = yield* SessionHost.host(plan, { match: "harbor", signature: "harbor/1" })
    const [link, remote] = yield* Transport.pair()
    yield* server.serve(null, remote)
    const watcher = yield* SessionHost.join(RaceGame, link, {
      match: "harbor", signature: "harbor/1", player: null
    })
    // The authority plays the only seat itself, so nothing waits on the spectator.
    for (let at = 0; at < 5; at++) yield* server.advance({ "0": Input.neutral })
    for (let tries = 0; tries < 100 && watcher.session.confirmed.tick < 5; tries++) {
      yield* Effect.sleep("1 millis")
      yield* watcher.settle
    }
    assert.equal(watcher.session.confirmed.tick, 5)
    together(watcher, server)
    assert.equal(server.peers[0]!.received, 0)
  }))

/** Host a game, let one client join it and play a few ticks. Answers with the props of each. */
const shared = <S extends Shape>(
  match: Session.Child<S>, joined = (_host: Session.Running<never, never, S>) => {}
) => Effect.gen(function*() {
  const server = yield* SessionHost.host(match, { match: "vault", signature: "vault/1", checkpointInterval: 1 })
  const [link, remote] = yield* Transport.pair()
  yield* server.serve("0", remote)
  const client = yield* SessionHost.join(match.game, link, { match: "vault", signature: "vault/1", player: "0" })
  joined(server.session)
  yield* race(client, server, 5)
  assert.equal(client.session.confirmed.tick, 5)
  together(client, server)
  return { client: client.session.plan.props, host: server.session.plan.props, game: client.session.confirmed.game }
})

it.live("a client has the bigint and the Infinity its host has in its props", () => Effect.gen(function*() {
  class Vault extends Node.Service<Vault>()("Vault", {
    props: Schema.Struct({ rate: Schema.BigInt, space: Schema.Number }),
    make: Effect.fnUntraced(function*({ rate, space }: { readonly rate: bigint; readonly space: number }) {
      const coins = yield* Node.state("0")
      yield* Node.process(coins.update(coins => String(BigInt(coins) + rate)))
      return { coins: coins.get, full: Effect.map(coins.get, coins => Number(coins) >= space) }
    })
  }) {}
  const props = { rate: 3n, space: Infinity }
  const { client, host, game } = yield* shared(
    Session.online(Node.simulation(Vault), { room: "vault", seats: 1, props }))
  assert.deepEqual(host, props)
  assert.deepEqual(client, props)
  assert.deepEqual(game.read(Effect.all), { coins: "15", full: false })
}))

it.live("a client has an Infinity in its props where its game would take the null of plain JSON", () =>
  Effect.gen(function*() {
    class Gate extends Node.Service<Gate>()("Gate", {
      props: Schema.Struct({ limit: Schema.optional(Schema.NullOr(Schema.Number)) }),
      make: (_: { readonly limit?: number | null | undefined }) => Effect.void
    }) {}
    for (const limit of [Infinity, null, 2, undefined]) {
      const { client } = yield* shared(Session.online(Node.simulation(Gate), { room: "vault", seats: 1, props: { limit } }))
      assert.deepEqual(client, limit === undefined ? {} : { limit })
    }
  }))

it.live("a client starts from the bigint and the Infinity in the state of its host", () => Effect.gen(function*() {
  class Purse extends Node.Service<Purse>()("Purse", {
    make: Effect.fnUntraced(function*() {
      const coins = yield* Node.state(10n, { schema: Schema.BigInt })
      const space = yield* Node.state<number | null>(null, { schema: Schema.NullOr(Schema.Number) })
      yield* Node.connect(Node.joined, () => space.set(Infinity))
      yield* Node.process(coins.update(coins => coins + 1n))
      return { coins: coins.get, space: space.get }
    })
  }) {}
  const server = yield* SessionHost.host(Session.online(Node.simulation(Purse), { room: "vault", seats: 1 }), {
    match: "vault", signature: "vault/1"
  })
  for (let tick = 0; tick < 5; tick++) yield* server.advance({ "0": Input.neutral })
  const [link, remote] = yield* Transport.pair()
  yield* server.serve(null, remote)
  const client = yield* SessionHost.join(Node.simulation(Purse), link, { match: "vault", signature: "vault/1", player: null })
  assert.deepEqual(client.session.confirmed.game.read(Effect.all), { coins: 15n, space: Infinity })
}))

it.live("a client hears what the authority sends as the host does, whatever its schema makes of it", () =>
  Effect.gen(function*() {
    const Prize = Schema.Struct({ coins: Schema.BigInt, limit: Schema.NullOr(Schema.Number), lap: Schema.NumberFromString })
    class Won extends Message.authority("Won", { prize: Prize }) {
      /** A field of the class and not of the message. It stays on the machine that made it. */
      readonly shown = false
    }
    class Podium extends Node.Service<Podium>()("Podium", {
      make: Effect.fnUntraced(function*() {
        const prizes = yield* Node.state<readonly (typeof Prize.Type)[]>([], { schema: Schema.Array(Prize) })
        yield* Node.connect(Node.told(Won), ({ prize }) => prizes.update(prizes => [...prizes, prize]))
        return prizes.get
      })
    }) {}
    const prizes = [{ coins: 3n, limit: Infinity, lap: 1 }, { coins: 4n, limit: null, lap: 2 }]
    const Game = Node.simulation(Podium, { accepts: [Won] })
    const { game } = yield* shared(Session.online(Game, { room: "vault", seats: 1 }), host => {
      for (const prize of prizes) host.submit(new Won({ prize }))
    })
    assert.deepEqual(game.read(prizes => prizes), prizes)
  }))

const Stick = Input.actions("Stick", { Move: Input.axis([Input.keys("KeyA", "KeyD")]) })
class Car extends Node.Service<Car>()("Car", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    const x = yield* Node.state(0)
    yield* Node.process(Effect.flatMap(Node.input(Stick, player), ({ Move }) => x.update(x => x + Move)))
    return x.get
  })
}) {}
class Track extends Node.Service<Track>()("Track", {
  make: Effect.fnUntraced(function*() {
    const cars = yield* Node.group("Cars", Car)
    yield* Node.connect(Node.joined, player => cars.spawn({ player }))
    yield* Node.connect(Node.left, player => cars.free(car => car.player === player))
    return Effect.flatMap(cars.all, Effect.all)
  })
}) {}
const TrackGame = Node.simulation(Track, { input: [Stick] })
const stick = (move: number): Input.Frame => ({ actions: { [Stick.Move.id]: move }, groups: [], messages: [] })

/**
 * One car whose player pushes the stick in tick 1 and then says nothing, twenty ticks into the match. The car joins in
 * tick 1 and moves from tick 2 on.
 */
const pushed = Effect.gen(function*() {
  const server = yield* SessionHost.host(Session.online(TrackGame, { room: "track", seats: 1 }), {
    match: "track", signature: "track/1"
  })
  const [link, remote] = yield* Transport.pair()
  yield* server.serve("0", remote)
  const send = (tick: number, move: number) => link.send(server.wire.input("track", "0", tick, stick(move)))
  const advance = (ticks: number) => Effect.repeat(server.advance(), { times: ticks - 1 })
  const x = () => server.session.confirmed.game.read(cars => cars)[0]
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
  assert.equal(x(), open - 1)
}))

it.live("late frames that arrive out of order leave the newest one in charge", () => Effect.gen(function*() {
  const { advance, send, server, x } = yield* pushed
  const open = server.session.confirmed.tick
  yield* send(10, 0)
  yield* send(9, 1)
  yield* advance(20)
  assert.equal(x(), open - 1)
}))

it.live("a frame in time counts from its own tick, whatever a late one held", () => Effect.gen(function*() {
  const { advance, send, server, x } = yield* pushed
  const open = server.session.confirmed.tick
  yield* send(10, 0)
  yield* send(open + 4, -1)
  yield* advance(20)
  assert.equal(x(), open - 1 - (server.session.confirmed.tick - open - 3))
}))

class Broken extends Node.Service<Broken>()("Broken", {
  make: () => Effect.asVoid(Node.after("50 millis", Effect.die(new Error("the tenth tick is wrong"))))
}) {}

it.live("a match whose rule throws says so and lets its players go", () => Effect.gen(function*() {
  const logged: string[] = []
  const logger = Logger.make(({ cause, message }) => { logged.push(`${String(message)} ${Cause.pretty(cause)}`) })
  const server = yield* SessionHost.host(Session.online(Node.simulation(Broken), { room: "broken", seats: 1 }), {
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
  const server = yield* SessionHost.host(Session.online(TrackGame, { room: "clock", seats: 1 }), {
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
