import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Fiber, Latch } from "effect"
import { TestClock } from "effect/testing"
import { Transport } from "arcadekit/transport"

const names = ["game", "social"] as const
const split = Effect.gen(function*() {
  const [a, b] = yield* Transport.pair()
  const [left, right] = yield* Effect.all([Transport.multiplex(a, names), Transport.multiplex(b, names)], { concurrency: 2 })
  return { a, b, left, right }
})

it.effect("routes opaque text in FIFO order and keeps the party open after a game closes", () =>
  Effect.gen(function*() {
    const { left, right } = yield* split
    yield* left.social.send("invite")
    yield* left.game.send("snapshot")
    yield* left.game.send("frame")
    yield* left.game.close
    yield* left.game.close
    assert.equal(yield* right.game.receive, "snapshot")
    assert.equal(yield* right.game.receive, "frame")
    assert.equal((yield* Effect.flip(right.game.receive)).reason, "closed")
    assert.equal((yield* Effect.flip(left.game.send("late"))).reason, "closed")
    assert.equal(yield* right.social.receive, "invite")
    yield* right.social.send("🌏")
    assert.equal(yield* left.social.receive, "🌏")
    yield* Effect.all([left.social.close, right.social.close], { concurrency: 2 })
  }))

it.effect("routes bytes as bytes, in order with the texts of the route", () =>
  Effect.gen(function*() {
    const { left, right } = yield* split, some = Uint8Array.of(1, 0, 255)
    yield* left.social.send(some)
    yield* left.game.send("a")
    yield* left.game.send(some)
    yield* left.game.send(new Uint8Array(0))
    yield* left.game.send("b")
    assert.deepEqual([
      yield* right.game.receive, yield* right.game.receive, yield* right.game.receive, yield* right.game.receive
    ], ["a", some, new Uint8Array(0), "b"])
    assert.deepEqual(yield* right.social.receive, some)
    assert.equal((yield* Effect.flip(left.game.send(new Uint8Array(1_048_575)))).reason, "oversized")
  }))

it.effect("fails invalid, inconsistent, timed-out and interrupted handshakes and releases the link", () =>
  Effect.gen(function*() {
    for (const labels of [["", "x"], ["x", "x"], ["x".repeat(4096)]] as const) {
      const [a, b] = yield* Transport.pair()
      assert.equal((yield* Effect.flip(Transport.multiplex(a, labels))).reason, "protocol")
      assert.equal((yield* Effect.flip(b.receive)).reason, "closed")
    }
    const [a, b] = yield* Transport.pair()
    yield* b.send(JSON.stringify({ _tag: "Hello", version: 2, names: ["social", "game"] }))
    assert.equal((yield* Effect.flip(Transport.multiplex(a, names))).reason, "protocol")
    const [c, d] = yield* Transport.pair()
    const waiting = yield* Effect.forkScoped(Effect.flip(Transport.multiplex(c, names)))
    yield* d.receive
    yield* TestClock.adjust(5001)
    assert.equal((yield* Fiber.join(waiting)).reason, "protocol")
    const [e, f] = yield* Transport.pair()
    const setup = yield* Effect.forkScoped(Transport.multiplex(e, names))
    yield* f.receive
    yield* Fiber.interrupt(setup)
    assert.equal((yield* Effect.flip(f.receive)).reason, "closed")
  }))

it.effect("enforces UTF-8 framing and isolates an undrained route", () =>
  Effect.gen(function*() {
    const { left, right } = yield* split
    assert.equal((yield* Effect.flip(left.game.send("é".repeat(524288)))).reason, "oversized")
    for (let i = 0; i < 65; i++) {
      yield* left.social.send("x")
      yield* left.game.send(String(i))
      assert.equal(yield* right.game.receive, String(i))
    }
    assert.equal((yield* Effect.flip(right.social.receive)).reason, "backpressure")
    assert.equal((yield* Effect.flip(left.social.receive)).reason, "backpressure")
    yield* right.game.send("healthy")
    assert.equal(yield* left.game.receive, "healthy")
  }))

it.effect("rejects malformed packets or unknown routes and wakes all endpoints on disconnect", () =>
  Effect.gen(function*() {
    for (const text of ["not json", '{"_tag":"Data","route":2,"payload":"x"}', '{"_tag":"Close","route":0}', Uint8Array.of(0), Uint8Array.of(0, 2, 1), undefined]) {
      const { left, b } = yield* split
      const waiting = yield* Effect.forkScoped(Effect.flip(left.game.receive))
      if (text) yield* b.send(text)
      else yield* b.close
      const reason = text ? "protocol" : "closed"
      assert.equal((yield* Fiber.join(waiting)).reason, reason)
      assert.equal((yield* Effect.flip(left.social.receive)).reason, reason)
    }
  }))

it.effect("bounds outgoing data during a stalled write and releases the writer with its scope", () =>
  Effect.gen(function*() {
    const entered = Latch.makeUnsafe(), stopped = Latch.makeUnsafe()
    const link = yield* Effect.scoped(Effect.gen(function*() {
      const [a, b] = yield* Transport.pair()
      const block: Transport.Connection = {
        ...a, send: packet => JSON.parse(String(packet))._tag === "Hello" ? a.send(packet)
          : Effect.andThen(entered.open, Effect.never).pipe(Effect.ensuring(stopped.open))
      }
      const [client] = yield* Effect.all([Transport.multiplex(block, names), Transport.multiplex(b, names)], { concurrency: 2 })
      yield* client.game.send("first")
      yield* entered.await
      for (let i = 0; i < 64; i++) yield* client.social.send("pending")
      assert.equal((yield* Effect.flip(client.social.send("overflow"))).reason, "backpressure")
      yield* client.game.send("next")
      return client.game
    }))
    yield* stopped.await
    assert.equal((yield* Effect.flip(link.receive)).reason, "closed")
  }))

it.effect("an active bulk writer yields a turn to the game and drains data before close", () =>
  Effect.gen(function*() {
    const [a, b] = yield* Transport.pair()
    const order: number[] = []
    const traced: Transport.Connection = {
      ...a, send: text => Effect.suspend(() => {
        const packet = JSON.parse(String(text))
        if (packet._tag === "Data") order.push(packet.route)
        return a.send(text)
      })
    }
    const [left, right] = yield* Effect.all([
      Transport.multiplex(traced, names), Transport.multiplex(b, names)
    ], { concurrency: 2 })
    for (let i = 0; i < 20; i++) yield* left.social.send(String(i))
    yield* left.game.send("tick")
    yield* left.social.close
    assert.equal(yield* right.game.receive, "tick")
    for (let i = 0; i < 20; i++) assert.equal(yield* right.social.receive, String(i))
    assert.equal((yield* Effect.flip(right.social.receive)).reason, "closed")
    assert.ok(order.indexOf(0) >= 0 && order.indexOf(0) < 3)
  }))
