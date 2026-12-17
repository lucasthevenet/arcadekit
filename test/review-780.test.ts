// Regression cases for PR #780 at 8b5d655. Each asserts the intended behavior.
// Place in test/review-780.test.ts in a built checkout and run
// pnpm exec vitest run --project unit test/review-780.test.ts

import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Fiber, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Action, Event, Game, Scene, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { ClientHost } from "arcadekit/client"
import { ServerHost } from "arcadekit/server"
import { TestNetwork } from "arcadekit/testing"
import { human, Rally } from "../examples/server.ts"

class Paused extends Event.make("Paused") {}
class Resumed extends Event.make("Resumed") {}
class Pause extends Action.make("Pause", { events: [Paused] }) {}
class Resume extends Action.make("Resume", { events: [Resumed] }) {}
const Field = Scene.define({
  name: "Field", clock: Tick.fixed(20), model: Schema.Boolean, actions: [Pause, Resume]
}).logic({
  init: () => false,
  decide: { Pause: () => [new Paused()], Resume: () => [new Resumed()] },
  evolve: { Paused: () => true, Resumed: () => false }
})
const Match = Multiplayer.define(Game.fromScene(Field), {
  players: ["a"], input: {}, command: Schema.Literals(["pause", "resume"]),
  intent: ({ command }) => command === "pause" ? new Pause() : new Resume()
})
const setup = Effect.gen(function*() {
  const host = yield* Multiplayer.host(Match, {}, { match: "m" })
  const client = yield* Multiplayer.client(Match, "a", yield* host.snapshot("a"))
  return { host, client }
})

it.effect("an overtaking retry must not invalidate a packet delivered before its deadline", () =>
  Effect.gen(function*() {
    const { host, client } = yield* setup
    const ticket = yield* client.send("pause", { within: 1 })
    const one = yield* client.step()
    const two = yield* client.step()
    yield* host.receive("a", two.packet)
    yield* host.receive("a", one.packet)
    yield* host.step()
    yield* client.receive(yield* host.confirm())
    const outcome = yield* Effect.result(ticket.awaitConfirmed)
    assert.equal(outcome._tag === "Success" ? outcome.success._tag : outcome.failure._tag, "Accepted")
  }))

it.effect("an in-flight command from the previous join cannot settle a different ticket", () =>
  Effect.gen(function*() {
    const { host, client } = yield* setup
    yield* client.send("pause")
    const delayed = yield* client.step()
    yield* client.stop
    const next = yield* Multiplayer.client(Match, "a", yield* host.snapshot("a"))
    const resume = yield* next.send("resume")
    const fresh = yield* next.step()
    yield* host.receive("a", delayed.packet)
    yield* host.receive("a", fresh.packet)
    yield* host.step()
    yield* next.receive(yield* host.confirm())
    assert.equal((yield* resume.awaitConfirmed).action._tag, "Resume")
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
    yield* Effect.forkScoped(server.serve("coral", link.server), { startImmediately: true })
    // Mirror examples/server-view.ts and press Serve once immediately after join.
    let serve = false
    const join = yield* Effect.forkChild(Effect.gen(function*() {
      yield* ClientHost.start(Rally, "coral", link.client, {
        input: Effect.sync(() => {
          const input = { active: true, aim: 0, start: serve }
          serve = false
          return input
        })
      })
      serve = true
    }), { startImmediately: true })
    yield* TestClock.adjust(1000)
    yield* Fiber.join(join)
    const confirmed = yield* server.read(s => s.confirmed)
    assert.equal(serve, false, "the sampler saw the press")
    assert.equal(human(confirmed.tick, confirmed.model.coral.last), true, "the player is active")
    assert.equal(confirmed.model.playing, true)
  }))

it.effect("a fresh ClientHost may not execute a resume ahead of an accepted pause", () =>
  Effect.gen(function*() {
    const server = yield* ServerHost.open(Match, {}, { match: "m" })
    const join = Effect.gen(function*() {
      const link = yield* TestNetwork.pair()
      const serving = yield* Effect.forkScoped(server.serve("a", link.server))
      const handle = yield* ClientHost.open(Match, "a", link.client)
      return { handle, serving }
    })
    const waitFor = (count: number) => Effect.gen(function*() {
      while ((yield* server.stats).peers[0]!.received < count) yield* Effect.yieldNow
    })
    const first = yield* join
    yield* first.handle.advance
    const pause = yield* first.handle.send("pause")
    yield* first.handle.advance
    yield* waitFor(2)
    yield* first.handle.stop
    yield* Fiber.await(first.serving)
    const next = yield* join
    const resume = yield* next.handle.send("resume")
    assert.equal(resume.id, pause.id + 1)
    yield* next.handle.advance
    yield* waitFor(1)
    yield* server.advance
    yield* server.advance
    assert.equal((yield* resume.awaitConfirmed).action._tag, "Resume")
    assert.equal(yield* server.read(s => s.confirmed.model), false)
  }))
