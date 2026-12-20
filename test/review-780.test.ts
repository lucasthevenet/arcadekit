// Delivery regressions from the review of #780.
import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Fiber, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Message, Event, Scene, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { ClientHost } from "arcadekit/client"
import { ServerHost } from "arcadekit/server"
import { TestNetwork } from "arcadekit/testing"
import { serveInput } from "../examples/server/server-input.ts"
import { human, Rally } from "../examples/server/server.ts"

class Paused extends Event.make("Paused") {}
class Resumed extends Event.make("Resumed") {}
class Pause extends Message.player("Pause") {}
class Resume extends Message.player("Resume") {}
const Field = Scene.define({
  name: "Field", clock: Tick.fixed(20), model: Schema.Boolean, messages: [Pause, Resume],
  events: [Paused, Resumed]
}).logic({
  init: () => false,
  update: { Pause: $ => $.set(true).emit(new Paused()), Resume: $ => $.set(false).emit(new Resumed()) }
})
const Match = Multiplayer.bind(Multiplayer.define(Field, {
  maxPlayers: 1
}), ["a"])
const setup = Effect.gen(function*() {
  const host = yield* Multiplayer.host(Match, {}, { match: "m" })
  const client = yield* Multiplayer.client(Match, "a", yield* host.snapshot("a"))
  return { host, client }
})

it.effect("an overtaking retry must not invalidate a packet delivered before its deadline", () =>
  Effect.gen(function*() {
    const { host, client } = yield* setup
    const ticket = yield* client.player.send(new Pause(), { within: 1 })
    const one = yield* client.step()
    const two = yield* client.step()
    yield* host.receive("a", two.packet)
    yield* host.receive("a", one.packet)
    yield* host.step()
    yield* client.receive(yield* host.confirm())
    const outcome = yield* Effect.result(ticket.awaitConfirmed)
    assert.equal(outcome._tag, "Success")
  }))

it.effect("an in-flight command from the previous join cannot settle a different ticket", () =>
  Effect.gen(function*() {
    const { host, client } = yield* setup
    yield* client.player.send(new Pause())
    const delayed = yield* client.step()
    yield* client.stop
    const next = yield* Multiplayer.client(Match, "a", yield* host.snapshot("a"))
    const resume = yield* next.player.send(new Resume())
    const fresh = yield* next.step()
    yield* host.receive("a", delayed.packet)
    yield* host.receive("a", fresh.packet)
    yield* host.step()
    yield* next.receive(yield* host.confirm())
    assert.equal((yield* resume.awaitConfirmed).message._tag, "Resume")
  }))

it.effect("one lost input preceding an idle renderer must not look like a slow network", () =>
  Effect.gen(function*() {
    const { host, client } = yield* setup
    const tick = Effect.gen(function*() {
      yield* host.step()
      yield* client.receive(yield* host.confirm())
    })
    yield* host.receive("a", (yield* client.step()).packet)
    yield* tick
    const before = yield* client.lead
    yield* client.step() // lost upstream
    for (let i = 0; i < 60; i++) yield* tick // three seconds without stepping
    yield* host.receive("a", (yield* client.step()).packet)
    yield* tick
    assert.equal(yield* client.lead, before)
  }))

it.effect("a single Serve press at join survives the server example's network warmup", () =>
  Effect.gen(function*() {
    const link = yield* TestNetwork.pair({ latency: 5 })
    const server = yield* ServerHost.start(Rally, {}, { match: "court", seed: 17, confirmationDelay: 2, inputBudget: 16, sendCapacity: 16 })
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(Effect.sleep(33), Effect.sync(() => link.advance()))),
      { startImmediately: true })
    yield* Effect.forkScoped((yield* server.claim({ player: "coral" })).serve(link.server), { startImmediately: true })
    const serve = yield* serveInput
    serve.press() // Exactly one click while the snapshot is still crossing the link.
    const join = yield* Effect.forkChild(Effect.gen(function*() {
      const client = yield* ClientHost.join(Rally.definition, {
        match: "court", players: Rally.players, player: "coral", connect: Effect.succeed(link.client)
      }, {
        input: Effect.succeed({ active: true, aim: 0 })
      })
      const ticket = yield* serve.next(client.player)
      return yield* ticket.awaitConfirmed
    }), { startImmediately: true })
    yield* TestClock.adjust(1000)
    const receipt = yield* Fiber.join(join)
    assert.equal(receipt.message._tag, "Serve")
    const confirmed = yield* server.read(s => s.confirmed)
    assert.equal(human(confirmed.tick, confirmed.model.coral.last), true, "the player is active")
    assert.equal(confirmed.model.playing, true)
  }))

it.effect("a fresh ClientHost may not execute a resume ahead of an accepted pause", () =>
  Effect.gen(function*() {
    const server = yield* ServerHost.open(Match, {}, { match: "m" })
    const member = yield* server.claim({ player: "a" })
    const join = Effect.gen(function*() {
      const link = yield* TestNetwork.pair()
      const serving = yield* Effect.forkScoped(member.serve(link.server), { startImmediately: true })
      do { yield* server.advance } while (!(yield* server.read(s => s.confirmed.players[0]!.present)))
      const handle = yield* ClientHost.open(Match, "a", link.client)
      return { handle, serving }
    })
    const waitFor = (count: number) => Effect.gen(function*() {
      while ((yield* server.stats).peers[0]!.received < count) yield* Effect.yieldNow
    })
    const first = yield* join
    yield* first.handle.advance
    const pause = yield* first.handle.player.send(new Pause())
    yield* first.handle.advance
    yield* waitFor(2)
    yield* first.handle.stop
    yield* Fiber.await(first.serving)
    const next = yield* join
    const resume = yield* next.handle.player.send(new Resume())
    assert.equal(resume.id, pause.id + 1)
    yield* next.handle.advance
    yield* waitFor(1)
    yield* server.advance
    yield* server.advance
    assert.equal((yield* resume.awaitConfirmed).message._tag, "Resume")
    assert.equal(yield* server.read(s => s.confirmed.model), false)
  }))

it.effect("identical messages in different seat generations cannot settle one another's tickets", () =>
  Effect.gen(function*() {
    const { host, client } = yield* setup
    const old = yield* client.player.send(new Pause())
    const stale = yield* client.step()
    yield* client.stop
    const next = yield* Multiplayer.client(Match, "a", yield* host.snapshot("a"))
    const live = yield* next.player.send(new Pause())
    assert.equal(live.id, old.id)
    const waiter = yield* Effect.forkChild(live.awaitConfirmed, { startImmediately: true })
    const input = yield* next.step()
    assert.equal((yield* host.receive("a", stale.packet))._tag, "Stale")
    assert.equal((yield* host.step()).frame.receipts.length, 0)
    yield* next.receive(yield* host.confirm())
    assert.equal(waiter.pollUnsafe(), undefined)
    yield* host.receive("a", input.packet)
    yield* host.step()
    yield* next.receive(yield* host.confirm())
    assert.equal((yield* Fiber.join(waiter)).tick, 2)
  }))

it.effect("a retry cannot schedule Pause behind an earlier packet's deadline-bound Resume", () =>
  Effect.gen(function*() {
    const { host, client } = yield* setup
    const pause = yield* client.player.send(new Pause())
    const resume = yield* client.player.send(new Resume(), { within: 1 })
    const one = yield* client.step()
    const two = yield* client.step()
    yield* host.receive("a", two.packet)
    yield* host.receive("a", one.packet)
    for (let i = 0; i < 2; i++) {
      yield* host.step()
      yield* client.receive(yield* host.confirm())
    }
    assert.ok((yield* pause.awaitConfirmed).tick <= (yield* resume.awaitConfirmed).tick)
    assert.equal(yield* host.read(s => s.confirmed.model), false)
  }))

it.effect("a single retry spans predicted and future ticks without backdating sampled input", () =>
  Effect.gen(function*() {
    const { host, client } = yield* setup
    const first = yield* client.player.send(new Pause(), { within: 1 })
    yield* client.step()
    const second = yield* client.player.send(new Resume(), { within: 1 })
    yield* client.step()
    const third = yield* client.player.send(new Pause())
    const packet = (yield* client.step()).packet
    yield* host.step()
    const update = yield* host.receive("a", packet)
    assert.deepEqual(update.rollback, { from: 1, through: 1 })
    assert.equal((yield* host.receive("a", packet))._tag, "Duplicate")
    assert.deepEqual(yield* host.read(s => s.missing), ["a"])
    for (const ticket of [first, second, third]) {
      const tick = ticket.id
      if (tick > 1) yield* host.step()
      const frame = yield* host.confirm()
      assert.equal(JSON.parse(frame).players[0].commands.length, 1)
      yield* client.receive(frame)
      assert.equal((yield* ticket.awaitConfirmed).tick, tick)
    }
    assert.equal(yield* client.checkpoint, yield* host.checkpoint)
  }))
