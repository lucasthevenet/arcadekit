import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Action, Event, Input, Policy, Scene, Session, Simulation, Tick } from "arcadekit"
import { Lobby, Pause, Relay, Start } from "../examples/relay.ts"

class Moved extends Event.make("Moved") {}
class Move extends Action.player("Move", { events: [Moved] }) {}
const Arena = Scene.define({
  name: "Arena", clock: Tick.fixed(20), model: Schema.Finite,
  input: { x: Input.axis() }, actions: [Move]
}).logic({
  init: () => 0,
  decide: { Move: () => [new Moved()] },
  evolve: { Moved: n => n + 1 },
  step: $ => $.set($.model + $.input.x)
})

it.effect("direct scenes, definitions and restored runs agree across clock owners", () =>
  Effect.gen(function*() {
    const manual = yield* Session.open(Arena, {}, { seed: 123 })
    const auto = yield* Session.start(Simulation.fromScene(Arena), {}, {
      seed: 123, input: Effect.succeed({ x: 0.25 })
    })
    assert.ok(!("step" in auto))
    for (let i = 1; i <= 3; i++) {
      const a = yield* auto.player.send(new Move())
      const b = yield* manual.player.send(new Move())
      yield* manual.step({ x: 0.25 })
      yield* TestClock.adjust(50)
      assert.equal(yield* auto.checkpoint, yield* manual.checkpoint)
      assert.deepEqual(yield* a.awaitConfirmed, yield* b.awaitConfirmed)
    }
    const restored = yield* Session.restore(Arena, yield* auto.checkpoint)
    assert.equal(yield* restored.checkpoint, yield* manual.checkpoint)
    yield* auto.stop
    yield* auto.awaitExit
    assert.ok((yield* Effect.flip(auto.read(s => s.tick))) instanceof Session.Closed)
  }))

it.effect("sampler, policy and tick failures terminate the driver and close pending tickets", () =>
  Effect.gen(function*() {
    const auto = yield* Session.start(Arena, {}, { input: Effect.fail("disconnected") })
    const pending = yield* auto.player.send(new Move())
    const policy = Policy.on(Arena, Moved).make(() => Effect.fail("offline"))
    const ranked = yield* Session.start(Simulation.fromScene(Arena).pipe(Simulation.withPolicy(policy)), {})
    yield* ranked.player.send(new Move())
    const crash = Scene.define({ name: "Crash", clock: Tick.fixed(20), model: Schema.Int })
      .logic({ init: () => 0, step: () => { throw Error("crash") } })
    const broken = yield* Session.start(crash, {})
    yield* TestClock.adjust(50)
    assert.equal(yield* Effect.flip(auto.awaitExit), "disconnected")
    assert.ok((yield* Effect.flip(pending.awaitConfirmed)) instanceof Session.Closed)
    assert.equal(yield* Effect.flip(ranked.awaitExit), "offline")
    assert.ok((yield* Effect.flip(broken.awaitExit)) instanceof Simulation.TickFailed)
  }))

it.effect("managed compositions keep scene routing, pause and restore on tick boundaries", () =>
  Effect.gen(function*() {
    const session = yield* Session.start(Relay, {})
    yield* session.send(Lobby, new Start({ runId: "1" }))
    yield* TestClock.adjust(17)
    assert.equal(yield* session.read(s => s.current.name), "Race")
    yield* session.transition(Scene.push(Pause, {}))
    yield* TestClock.adjust(34)
    const paused = yield* session.read(s => s.scenes[0]!.state.tick)
    yield* TestClock.adjust(50)
    assert.equal(yield* session.read(s => s.scenes[0]!.state.tick), paused)
    const restored = yield* Session.restore(Relay, yield* session.checkpoint)
    assert.equal(yield* restored.read(s => s.current.name), "Pause")
  }))

it.effect("closing a managed scope interrupts a blocked sampler and closes queued tickets", () =>
  Effect.gen(function*() {
    let closed = 0
    const [live, ticket] = yield* Effect.scoped(Effect.gen(function*() {
      const session = yield* Session.start(Arena, {}, {
        input: Effect.never.pipe(Effect.ensuring(Effect.sync(() => { closed++ })))
      })
      const pending = yield* session.player.send(new Move())
      yield* TestClock.adjust(50)
      return [session, pending] as const
    }))
    yield* live.awaitExit
    assert.equal(closed, 1)
    assert.ok((yield* Effect.flip(ticket.awaitConfirmed)) instanceof Session.Closed)
  }))
