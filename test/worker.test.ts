import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { describe, expect, it as test } from "@effect/vitest"
import { Effect } from "effect"
import { Player, Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { RaceLogic } from "../examples/harbor/index.ts"
import { Current, CurrentLogic, Dive, Pad, Pause, project, room, signature, Turn } from "../examples/worker/worker.ts"

// Little Current: the page's controls, and what the thread confirms.

const skipper = Player.Id.make("0")
const shoal = () => Story.simulate(CurrentLogic, { roster: [skipper] })

describe("the shoal of Little Current", () => {
  test.effect("turns on its player's own message and says so once", () => Effect.gen(function*() {
    const story = yield* shoal()
    story.tick(2)
    story.submit(skipper, Current, new Turn())
    story.tick()
    expect(story.model(Current)!.direction).toBe(-1)
    expect(story.model(Current)!.turns).toBe(1)
    expect(story.events.filter(fact => fact.tag === "Turned").length).toBe(1)
    story.tick(3)
    expect(story.events.filter(fact => fact.tag === "Turned").length).toBe(1)
  }))

  test.effect("stops swimming while paused and picks up where it left off", () => Effect.gen(function*() {
    const story = yield* shoal()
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
  }))

  test.effect("steers between the press of a dive button and its release", () => Effect.gen(function*() {
    const story = yield* shoal()
    story.tick()
    const start = story.model(Current)!.y
    story.submit(skipper, Current, new Dive({ by: -1 }))
    story.tick(3)
    const rising = story.model(Current)!.y
    expect(rising).toBeLessThan(start)
    story.submit(skipper, Current, new Dive({ by: 0 }))
    story.tick(3)
    expect(story.model(Current)!.y).toBe(rising)
  }))

  test.effect("holding the dive axis steers with no message at all", () => Effect.gen(function*() {
    const story = yield* shoal()
    story.tick()
    const start = story.model(Current)!.y
    story.hold(skipper, Pad.dive, 1)
    story.tick(3)
    expect(story.model(Current)!.y).toBeGreaterThan(start)
  }))

  test.effect("every fish is a pure function of the head of the shoal", () => Effect.gen(function*() {
    const story = yield* shoal()
    story.tick(7)
    const model = story.model(Current)!
    const buffer = project(model)
    expect(new Float32Array(project(model))).toEqual(new Float32Array(buffer))
    // The page reuses one buffer for every draw, so the same model has to fill it the same way.
    const reused = project(model, buffer)
    expect(reused).toBe(buffer)
    expect(new Float32Array(reused)[1]).toBe(model.turns)
  }))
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
