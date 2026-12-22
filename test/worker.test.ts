import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { describe, expect, it as test } from "vitest"
import { Effect, Fiber, Schema } from "effect"
import { Event, Input, Message, Player, Scene, Session, Tick } from "arcadekit"
import { Scalar } from "arcadekit/math"
import { SessionHost } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { WorkerHost } from "arcadekit/worker"
import { RaceLogic } from "../examples/harbor/index.ts"
import { Current, CurrentLogic, Dive, Pad, Pause, project, room, signature, Turn } from "../examples/worker/worker.ts"
import { Starfall, Paint } from "../examples/timers/timers.ts"

// `WorkerHost` serves scenes of the old runtime, which phase 6 deletes. Little Current itself hosts a kernel session
// on its thread now, so these cases keep their own copy of the rules it used to have.
class Dip extends Message.make("Dip") {}
class Dipped extends Event.make("Dipped") {}
const Drift = Scene.define({
  name: "Drift", clock: Tick.fixed(30), input: Input.layout({ dive: Input.axis() }), messages: [Dip],
  events: [Dipped],
  model: Schema.Struct({ x: Schema.Finite, y: Schema.Finite, direction: Schema.Int, turns: Schema.Int })
}).logic({
  init: () => ({ x: 330, y: 208, direction: 1, turns: 0 }),
  update: { Dip: $ => $.evolve({ direction: d => -d, turns: n => n + 1 }).emit(new Dipped()) },
  step: $ => $.evolve({
    x: x => Scalar.wrap(x + $.model.direction * 2, 0, 800),
    y: y => Scalar.clamp(y + $.input.dive * 4, 60, 334)
  })
})
const rows = (state: Scene.State<typeof Drift.spec>, reuse?: ArrayBuffer) => {
  const buffer = reuse?.byteLength === 16 ? reuse : new ArrayBuffer(16)
  const out = new Float32Array(buffer)
  const { x, y, direction, turns } = state.model
  out[0] = x
  out[1] = y
  out[2] = direction
  out[3] = turns
  return buffer
}

it.live("transferred buffers, typed events and checkpoints agree with local simulation", () =>
  Effect.gen(function*() {
    const { port1, port2 } = new MessageChannel()
    const detach = WorkerHost.serve(Drift, port1, { project: rows })
    yield* Effect.addFinalizer(() => Effect.sync(() => { detach(); port1.close() }))
    const host = yield* WorkerHost.open(Drift, port2, { props: {}, seed: 86 })
    let local = Drift.initial({}, { seed: 86 }), previous = host.initial
    for (let i = 0; i < 90; i++) {
      const batch = { input: { dive: Math.sin(i) }, messages: i % 9 === 0 ? [new Dip()] : [] }
      const next = yield* host.step(batch, previous.buffer)
      assert.equal(previous.buffer!.byteLength, 0)
      const frame = Drift.step(local, batch)
      local = frame.state
      if (i % 9 === 0) assert.ok(next.events[0] instanceof Dipped)
      assert.deepEqual(next.events, frame.events)
      assert.equal(next.tick, local.tick)
      assert.deepEqual(next.buffer, rows(local))
      previous = next
    }
    assert.equal(yield* host.checkpoint, Drift.checkpoint(local))
    assert.equal((yield* Effect.flip(host.step({ input: { dive: NaN } }))).reason, "invalid")
    assert.equal((yield* host.step()).tick, 91)
    yield* host.stop
    assert.equal((yield* Effect.flip(host.checkpoint)).reason, "closed")
  }))

it.live("checkpoint handoff preserves timers and random streams", () =>
  Effect.gen(function*() {
    const { port1, port2 } = new MessageChannel()
    const detach = WorkerHost.serve(Starfall, port1)
    yield* Effect.addFinalizer(() => Effect.sync(() => { detach(); port1.close() }))
    let state = Starfall.initial({}, { seed: 44 })
    for (let i = 0; i < 35; i++) state = Starfall.step(state).state
    const host = yield* WorkerHost.open(Starfall, port2, { checkpoint: Starfall.checkpoint(state) })
    assert.equal(host.initial.tick, 35)
    const messages = [Starfall.local(new Paint())]
    const frame = yield* host.step({ messages })
    assert.equal(frame.events.length, 2)
    assert.equal(yield* host.checkpoint, Starfall.checkpoint(Starfall.step(state, { messages }).state))
  }))

it.live("rejects incompatible builds during handshake", () => Effect.gen(function*() {
  const { port1, port2 } = new MessageChannel()
  const detach = WorkerHost.serve(Drift, port1, { build: "old" })
  try {
    const failure = yield* Effect.scoped(Effect.flip(
      WorkerHost.open(Drift, port2, { props: {} }, { build: "new" })))
    assert.equal(failure.reason, "remote")
    assert.match(failure.detail, /Incompatible/)
  } finally { detach(); port1.close() }
}))

it.live("one outstanding frame, no orphaned worker after interruption", () =>
  Effect.gen(function*() {
    const { port1, port2 } = new MessageChannel()
    const detach = WorkerHost.serve(Drift, port1)
    yield* Effect.addFinalizer(() => Effect.sync(() => port1.close()))
    const host = yield* WorkerHost.open(Drift, port2, { props: {} })
    detach()
    const job = yield* Effect.forkScoped(host.step(), { startImmediately: true })
    assert.equal((yield* Effect.flip(host.step())).reason, "busy")
    yield* Fiber.interrupt(job)
    assert.equal((yield* Effect.flip(host.step())).reason, "closed")
  }))

it.live("unresponsive endpoints time out", () => Effect.gen(function*() {
  const { port1, port2 } = new MessageChannel()
  try {
    const failure = yield* Effect.scoped(Effect.flip(
      WorkerHost.open(Drift, port2, { props: {} }, { timeoutMs: 25 })))
    assert.equal(failure.reason, "timeout")
  } finally { port1.close() }
}))

// Little Current on the kernel: the page's controls, and what the thread confirms.

const skipper = Player.Id.make("0")
const shoal = () => Story.simulate(CurrentLogic, { roster: [skipper] })

describe("the shoal of Little Current", () => {
  test("turns on its player's own message and says so once", () => {
    const story = shoal()
    story.tick(2)
    story.submit(skipper, Current, new Turn())
    story.tick()
    expect(story.model(Current)!.direction).toBe(-1)
    expect(story.model(Current)!.turns).toBe(1)
    expect(story.events.filter(fact => fact.tag === "Turned").length).toBe(1)
    story.tick(3)
    expect(story.events.filter(fact => fact.tag === "Turned").length).toBe(1)
  })

  test("stops swimming while paused and picks up where it left off", () => {
    const story = shoal()
    story.tick(5)
    const swum = story.model(Current)!
    expect(swum.steps).toBe(5)
    story.submit(skipper, Current, new Pause())
    story.tick(5)
    const held = story.model(Current)!
    expect(held.steps).toBe(5)
    expect(held.x).toBe(swum.x)
    expect(held.running).toBe(false)
    story.submit(skipper, Current, new Pause())
    story.tick()
    expect(story.model(Current)!.steps).toBe(6)
  })

  test("steers between the press of a dive button and its release", () => {
    const story = shoal()
    story.tick()
    const start = story.model(Current)!.y
    story.submit(skipper, Current, new Dive({ by: -1 }))
    story.tick(3)
    const rising = story.model(Current)!.y
    expect(rising).toBeLessThan(start)
    story.submit(skipper, Current, new Dive({ by: 0 }))
    story.tick(3)
    expect(story.model(Current)!.y).toBe(rising)
  })

  test("holding the dive axis steers with no message at all", () => {
    const story = shoal()
    story.tick()
    const start = story.model(Current)!.y
    story.hold(skipper, Pad.dive, 1)
    story.tick(3)
    expect(story.model(Current)!.y).toBeGreaterThan(start)
  })

  test("every fish is a pure function of the head of the shoal", () => {
    const story = shoal()
    story.tick(7)
    const model = story.model(Current)!
    const buffer = project(model)
    expect(new Float32Array(project(model))).toEqual(new Float32Array(buffer))
    // The page reuses one buffer for every draw, so the same model has to fill it the same way.
    const reused = project(model, buffer)
    expect(reused).toBe(buffer)
    expect(new Float32Array(reused)[1]).toBe(model.turns)
  })
})

it.live("a worker thread hosts the match over its port and the page plays the member it is given", () =>
  Effect.gen(function*() {
    const { port1, port2 } = new MessageChannel()
    yield* Effect.addFinalizer(() => Effect.sync(() => {
      port1.close()
      port2.close()
    }))
    const inside = yield* Transport.port(port1)
    const outside = yield* Transport.port(port2)
    const host = yield* SessionHost.host(Session.online(CurrentLogic, { room, seats: 1 }), {
      match: room, signature, dt: 1 / 30, authority: "current"
    })
    // What `examples/worker/worker-thread.ts` does: the thread holds the member and greets the page with its name.
    const seat = yield* host.admit({ player: "0" })
    yield* inside.send(JSON.stringify({ player: seat.player, signature }))
    yield* seat.serve(inside)
    const greeting: { readonly player: string } = JSON.parse(yield* outside.receive)
    assert.equal(greeting.player, "0")
    const client = yield* SessionHost.join(CurrentLogic, outside, {
      match: room, signature, player: greeting.player, dt: 1 / 30
    })

    for (let at = 0; at < 12; at++) {
      const before = host.session.confirmed.tick
      yield* client.tick({ actions: { [Pad.dive.id]: 1 }, groups: [], messages: [] })
      // A port delivers on the next turn of the event loop, so the host confirms a moment later.
      for (let tries = 0; tries < 100 && host.session.confirmed.tick === before; tries++) {
        yield* Effect.sleep("1 millis")
        yield* Effect.orDie(host.advance())
      }
    }
    for (let tries = 0; tries < 100 && client.session.confirmed.tick < 12; tries++) {
      yield* Effect.sleep("1 millis")
      yield* client.settle
    }
    assert.equal(host.session.confirmed.tick, 12)
    assert.deepEqual(client.session.confirmed, host.session.confirmed)
    const head = host.session.confirmed.nodes.find(node => node.path === "LittleCurrent")!.model as { y: number }
    // The dive the page held is in what the thread confirmed, so the shoal really swam on the other side.
    assert.ok(head.y > 208)
  }))

// Kernel sessions, phase 3 of design/rendering-api/PLAN.md: a worker hosts one over its own port.

it.live("a worker hosts a kernel session and its client converges over the port", () =>
  Effect.gen(function*() {
    const { port1, port2 } = new MessageChannel()
    yield* Effect.addFinalizer(() => Effect.sync(() => {
      port1.close()
      port2.close()
    }))
    const inside = yield* Transport.port(port1)
    const outside = yield* Transport.port(port2)
    const server = yield* SessionHost.host(
      Session.online(RaceLogic, { room: "harbor", seats: 1, props: { laps: 1 } }),
      { match: "harbor", signature: "harbor/1", checkpointInterval: 4 }
    )
    yield* server.serve("0", inside)
    const client = yield* SessionHost.join(RaceLogic, outside, {
      match: "harbor", signature: "harbor/1", player: "0"
    })

    for (let at = 0; at < 12; at++) {
      const before = server.session.confirmed.tick
      yield* client.tick()
      // A port delivers on the next turn of the event loop, so the host confirms a moment later.
      for (let tries = 0; tries < 100 && server.session.confirmed.tick === before; tries++) {
        yield* Effect.sleep("1 millis")
        yield* server.advance()
      }
    }
    for (let tries = 0; tries < 100 && client.session.confirmed.tick < 12; tries++) {
      yield* Effect.sleep("1 millis")
      yield* client.settle
    }
    assert.equal(server.session.confirmed.tick, 12)
    assert.equal(client.session.confirmed.tick, 12)
    assert.deepEqual(client.session.confirmed, server.session.confirmed)
  }))
