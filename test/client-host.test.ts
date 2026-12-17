import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Fiber, Schema, Stream } from "effect"
import type { Scope } from "effect"
import { TestClock } from "effect/testing"
import { Action, Event, Simulation, Session, Input, Rejection, Scene, Tick } from "arcadekit"
import { ClientHost } from "arcadekit/client"
import { Multiplayer } from "arcadekit/multiplayer"
import { ServerHost } from "arcadekit/server"
import { TestNetwork } from "arcadekit/testing"

class Paused extends Event.make("Paused") {}
class Resumed extends Event.make("Resumed") {}
class AlreadyPaused extends Rejection.make("AlreadyPaused") {}
class Pause extends Action.player("Pause", { events: [Paused], rejects: [AlreadyPaused] }) {}
class Resume extends Action.player("Resume", { events: [Resumed] }) {}

const Field = Scene.define({
  name: "Field", clock: Tick.fixed(20),
  model: Schema.Struct({ paused: Schema.Boolean, a: Schema.Finite, b: Schema.Finite }),
  input: { a: Input.axis(), b: Input.axis() },
  actions: [Pause, Resume]
}).logic({
  init: () => ({ paused: false, a: 0, b: 0 }),
  decide: {
    Pause: ({ model }) => model.paused ? new AlreadyPaused() : [new Paused()],
    Resume: () => [new Resumed()]
  },
  evolve: {
    Paused: model => ({ ...model, paused: true }),
    Resumed: model => ({ ...model, paused: false })
  },
  step: $ => $.evolve({ a: $.model.a + $.input.a, b: $.model.b + $.input.b })
})

const input = { move: Input.axis() }
const Duel = Multiplayer.bind(Multiplayer.define(Simulation.fromScene(Field), {
  maxPlayers: 2,
  input,
  controls: ({ seats }) => ({ a: seats[0]!.move, b: seats[1]!.move })
}), ["a", "b"])

const period = 1000 / Field.spec.clock.hz

/** A server for player "a" behind a test link that moves one tick per simulation tick. */
function match(network: TestNetwork.Options, maxPrediction = 24) {
  return Effect.gen(function*() {
    const link = yield* TestNetwork.pair(network)
    const server = yield* ServerHost.start(Duel, {}, { match: "duel", maxPrediction })
    const frames: Scene.Frame<typeof Field.spec>[] = []
    yield* Effect.forkScoped(Stream.runForEach(server.frames, frame => Effect.sync(() => frames.push(frame))),
      { startImmediately: true })
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(Effect.sleep(period), Effect.sync(() => link.advance()))),
      { startImmediately: true })
    yield* Effect.forkScoped(server.serve("a", link.server), { startImmediately: true })
    const options = { maxPrediction }
    return { link, server, frames, options }
  })
}

/** Let the clock run until the snapshot has crossed the link. */
function join<A, E>(joining: Effect.Effect<A, E, Scope.Scope>) {
  return Effect.gen(function*() {
    const fiber = yield* Effect.forkChild(joining, { startImmediately: true })
    while (!fiber.pollUnsafe()) yield* TestClock.adjust(period)
    return yield* Fiber.join(fiber)
  })
}

function reservation(link: Effect.Success<ReturnType<typeof match>>["link"]) {
  return { match: "duel", players: Duel.players, player: "a", connect: Effect.succeed(link.client) } as const
}

const receipts = (frames: readonly Scene.Frame<typeof Field.spec>[]) => frames.flatMap(frame => frame.receipts)
const facts = (frames: readonly Scene.Frame<typeof Field.spec>[]) => frames.flatMap(frame => frame.events)

// Alternate the stick every tick so a prediction of the last input is always wrong.
function wobble() {
  let move = 1
  return Effect.sync(() => ({ move: move = -move }))
}

it.effect("a command sent right after joining is accepted once over a slow link", () =>
  Effect.gen(function*() {
    const { link, server, frames, options } = yield* match({ latency: 5 })
    const client = yield* join(ClientHost.join(Duel.definition, reservation(link), options))
    const ticket = yield* client.player.send(new Pause())
    yield* TestClock.adjust(2000)
    const receipt = yield* ticket.awaitConfirmed
    assert.ok(receipt._tag === "Accepted")
    assert.deepEqual(receipt.events, [new Paused()])
    assert.equal(facts(frames).filter(fact => fact instanceof Paused).length, 1)
    assert.equal(yield* server.read(s => s.confirmed.model.paused), true)
    assert.equal(yield* client.read(s => s.model.paused), true)
  }), 10_000)

it.effect("a rejected command resolves with its typed reason and is never applied again", () =>
  Effect.gen(function*() {
    const { link, frames, options } = yield* match({ latency: 5 })
    const client = yield* join(ClientHost.join(Duel.definition, reservation(link), options))
    const first = yield* client.player.send(new Pause())
    yield* TestClock.adjust(1000)
    assert.equal((yield* first.awaitConfirmed)._tag, "Accepted")
    const second = yield* client.player.send(new Pause())
    yield* TestClock.adjust(2000)
    const refusal = yield* second.awaitConfirmed
    assert.ok(refusal._tag === "Rejected" && refusal.reason instanceof AlreadyPaused)
    assert.deepEqual(receipts(frames).map(receipt => receipt._tag), ["Accepted", "Rejected"])
  }), 10_000)

it.effect("lost, duplicated and reordered packets still confirm every command once, in send order", () =>
  Effect.gen(function*() {
    const { link, frames, options } = yield* match({ seed: 7, latency: 3 })
    const client = yield* join(ClientHost.join(Duel.definition, reservation(link), options))
    // The snapshot and frames are sent once, so only input packets are lost. Both directions duplicate and reorder.
    link.shape({ latency: 3, jitter: 2, duplicate: 0.3, reorder: true, upstream: { loss: 0.3 } })
    const tickets = []
    for (let i = 0; i < 12; i++) {
      tickets.push(yield* client.player.send(i % 2 ? new Resume() : new Pause()))
      yield* TestClock.adjust(period * (i % 3))
    }
    yield* TestClock.adjust(3000)
    const results = []
    for (const ticket of tickets) results.push(yield* ticket.awaitConfirmed)
    assert.deepEqual(results.map(result => result._tag), Array(12).fill("Accepted"))
    for (let i = 1; i < results.length; i++) assert.ok(results[i]!.tick >= results[i - 1]!.tick)
    assert.equal(receipts(frames).length, 12)
    const order = Array.from({ length: 12 }, (_, i) => i % 2 ? "Resumed" : "Paused")
    assert.deepEqual(facts(frames).map(fact => fact._tag), order)
    assert.ok(link.upstream.lost > 0 && link.upstream.duplicated > 0 && link.downstream.duplicated > 0)
  }), 10_000)

it.effect("the lead follows the link's latency up and back down", () =>
  Effect.gen(function*() {
    const { link, options } = yield* match({ latency: 2 }, 40)
    const client = yield* join(ClientHost.join(Duel.definition, reservation(link), { ...options, input: wobble() }))
    const rollbacks = client.prediction.read(s => s.rollbacks)
    yield* TestClock.adjust(3000)
    const short = yield* client.lead
    const settled = yield* rollbacks
    yield* TestClock.adjust(1000)
    assert.equal(yield* rollbacks, settled, "the host hears every input in time")

    link.shape({ latency: 8 })
    yield* TestClock.adjust(1000)
    assert.ok((yield* rollbacks) > settled, "late inputs were predicted by the host")
    yield* TestClock.adjust(2000)
    const long = yield* client.lead
    assert.ok(long >= short + 12, `${long} rose from ${short}`)
    const caught = yield* rollbacks
    yield* TestClock.adjust(1000)
    assert.equal(yield* rollbacks, caught, "the raised lead lands every input before its tick is confirmed")

    link.shape({ latency: 2 })
    yield* TestClock.adjust(3000)
    assert.equal(yield* client.lead, short)
    assert.ok((yield* client.prediction.read(s => s.predicted.tick - s.confirmed.tick)) <= short)
  }), 10_000)

it.effect("after a render stall the client sends small bursts, regains its lead and confirms each command once", () =>
  Effect.gen(function*() {
    const { link, frames, options } = yield* match({ latency: 3 })
    const client = yield* join(ClientHost.open(Duel, "a", link.client, options))
    const tick = Effect.andThen(TestClock.adjust(period), client.advance)
    for (let i = 0; i < 60; i++) yield* tick
    const lead = yield* client.lead
    const ahead = client.prediction.read(s => s.predicted.tick - s.confirmed.tick)
    assert.ok((yield* ahead) >= lead - 2)

    const before = yield* client.player.send(new Pause())
    yield* tick
    yield* TestClock.adjust(1500)
    const during = yield* client.player.send(new Resume())
    yield* TestClock.adjust(1500)
    assert.equal(yield* ahead, 0)
    assert.equal(yield* client.lead, lead)

    for (let i = 0; i < lead; i++) {
      const sent = link.upstream.sent
      yield* tick
      assert.ok(link.upstream.sent - sent <= 2)
    }
    assert.ok((yield* ahead) >= lead - 2)
    for (let i = 0; i < 40; i++) yield* tick
    assert.equal((yield* before.awaitConfirmed)._tag, "Accepted")
    assert.equal((yield* during.awaitConfirmed)._tag, "Accepted")
    assert.deepEqual(facts(frames).map(fact => fact._tag), ["Paused", "Resumed"])
  }), 10_000)

it.effect("a round trip beyond maxPrediction caps the lead and lets the host predict the player", () =>
  Effect.gen(function*() {
    const { link, frames, options } = yield* match({ latency: 5, jitter: 2 }, 6)
    const client = yield* join(ClientHost.join(Duel.definition, reservation(link), { ...options, input: wobble() }))
    const exit = yield* Effect.forkChild(client.awaitExit, { startImmediately: true })
    yield* TestClock.adjust(2000)
    assert.equal(yield* client.lead, 6)
    const durable = yield* client.player.send(new Pause())
    const urgent = yield* client.player.send(new Resume(), { within: 2 })
    const rollbacks = yield* client.prediction.read(s => s.rollbacks)
    yield* TestClock.adjust(3000)
    assert.equal(exit.pollUnsafe(), undefined, "advance never exceeds the window")
    assert.ok((yield* client.prediction.read(s => s.rollbacks)) > rollbacks, "the host keeps predicting the player")
    assert.equal((yield* durable.awaitConfirmed)._tag, "Accepted")
    const expired = yield* Effect.flip(urgent.awaitConfirmed)
    assert.ok(expired instanceof Multiplayer.Expired && expired.id === urgent.id)
    assert.deepEqual(facts(frames).map(fact => fact._tag), ["Paused"])
    assert.equal(receipts(frames).length, 1)
  }), 10_000)

it.effect("a closed link fails pending tickets with Closed and the client with the transport failure", () =>
  Effect.gen(function*() {
    const { link, options } = yield* match({ latency: 5 })
    const client = yield* join(ClientHost.join(Duel.definition, reservation(link), options))
    const ticket = yield* client.player.send(new Pause())
    yield* TestClock.adjust(period)
    yield* link.server.close
    yield* TestClock.adjust(period)
    assert.ok((yield* Effect.flip(ticket.awaitConfirmed)) instanceof Session.Closed)
    const failure = yield* Effect.flip(client.awaitExit)
    assert.ok(failure._tag === "TransportFailure" && failure.reason === "closed")
    assert.ok((yield* Effect.flip(client.player.send(new Resume()))) instanceof Session.Closed)
  }), 10_000)
