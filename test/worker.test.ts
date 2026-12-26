import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { describe, expect, it as test } from "@effect/vitest"
import { Effect } from "effect"
import { Player, Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { RaceGame } from "./fixtures/harbor/index.ts"
import { Pad, project, room, ShoalGame, signature } from "./fixtures/worker/worker.ts"

// Little Current: the page's controls, and what the thread confirms.

const skipper = Player.Id.make("0")
const shoal = Story.simulate(ShoalGame, { roster: [skipper] })
type Open = Effect.Success<typeof shoal>
const head = (story: Open) => story.read(shoal => shoal.head)

describe("the shoal of Little Current", () => {
  test.effect("turns when its player asks and says so once", () => Effect.gen(function*() {
    const story = yield* shoal
    story.tick(2)
    story.raise(skipper, Pad.Turn)
    story.tick()
    expect(head(story).direction).toBe(-1)
    expect(head(story).turns).toBe(1)
    expect(story.emitted.filter(fact => fact.tag === "Turned").length).toBe(1)
    story.tick(3)
    expect(story.emitted.filter(fact => fact.tag === "Turned").length).toBe(1)
  }))

  test.effect("stops swimming while paused and picks up where it left off", () => Effect.gen(function*() {
    const story = yield* shoal
    story.tick(5)
    const swum = head(story)
    expect(swum.steps).toBe(5)
    story.raise(skipper, Pad.Pause)
    story.tick(5)
    const held = head(story)
    expect(held.steps).toBe(5)
    expect(held.x).toBe(swum.x)
    expect(story.read(shoal => shoal.running)).toBe(false)
    story.raise(skipper, Pad.Pause)
    story.tick()
    expect(head(story).steps).toBe(6)
  }))

  test.effect("steers between the press of a dive button and its release", () => Effect.gen(function*() {
    const story = yield* shoal
    story.tick()
    const start = head(story).y
    story.raise(skipper, Pad.Steer({ by: -1 }))
    story.tick(3)
    const rising = head(story).y
    expect(rising).toBeLessThan(start)
    story.raise(skipper, Pad.Steer({ by: 0 }))
    story.tick(3)
    expect(head(story).y).toBe(rising)
  }))

  test.effect("holding the dive axis steers as the dive buttons do", () => Effect.gen(function*() {
    const story = yield* shoal
    story.tick()
    const start = head(story).y
    story.hold(skipper, Pad.Dive, 1)
    story.tick(3)
    expect(head(story).y).toBeGreaterThan(start)
  }))

  test.effect("every fish is a pure function of the head of the shoal", () => Effect.gen(function*() {
    const story = yield* shoal
    story.tick(7)
    const first = head(story)
    const buffer = project(first)
    expect(new Float32Array(project(first))).toEqual(new Float32Array(buffer))
    // One buffer can be filled again for every draw, so the same head has to fill it the same way.
    const reused = project(first, buffer)
    expect(reused).toBe(buffer)
    expect(new Float32Array(reused)[1]).toBe(first.turns)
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
    const host = yield* SessionHost.host(Session.online(ShoalGame, { room, seats: 1 }), {
      match: room, signature, dt: 1 / 30, authority: "current"
    })
    // What `test/fixtures/worker/worker-thread.ts` does: the thread holds the member and greets the page with its name.
    const seat = yield* host.admit({ player: "0" })
    yield* inside.send(JSON.stringify({ player: seat.player, signature }))
    yield* seat.serve(inside)
    const greeting: { readonly player: string } = JSON.parse(yield* outside.receive)
    assert.equal(greeting.player, "0")
    const client = yield* SessionHost.join(ShoalGame, outside, {
      match: room, signature, player: greeting.player, dt: 1 / 30
    })

    for (let at = 0; at < 12; at++) {
      const before = host.session.confirmed.tick
      yield* client.tick({ actions: { [Pad.Dive.id]: 1 }, groups: [], messages: [] })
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
    assert.equal(client.session.confirmed.tick, 12)
    assert.equal(client.session.checkpoint(), host.session.checkpoint())
    // The dive the page held is in what the thread confirmed, so the shoal really swam on the other side.
    assert.ok(host.session.confirmed.game.read(shoal => shoal.head).y > 208)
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
      Session.online(RaceGame, { room: "harbor", seats: 1, props: { laps: 1 } }),
      { match: "harbor", signature: "harbor/1", checkpointInterval: 4 }
    )
    yield* server.serve("0", inside)
    const client = yield* SessionHost.join(RaceGame, outside, {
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
    assert.equal(client.session.checkpoint(), server.session.checkpoint())
  }))
