import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Fiber } from "effect"
import type { Socket } from "effect/socket"
import { TestClock } from "effect/testing"
import { Transport } from "arcadekit/transport"

class SocketStub implements Transport.WebSocketLike {
  readyState = 1
  bufferedAmount = 0
  binaryType = "blob"
  sent: unknown[] = []
  closes = 0
  handlers = new Map<string, (event: Socket.WebSocketEvent) => void>()
  addEventListener(type: string, fn: (event: Socket.WebSocketEvent) => void) { this.handlers.set(type, fn) }
  removeEventListener(type: string, fn: (event: Socket.WebSocketEvent) => void) {
    if (this.handlers.get(type) === fn) this.handlers.delete(type)
  }
  emit(type: string, data?: unknown) { this.handlers.get(type)?.({ type, data }) }
  send(data: unknown) { this.sent.push(data) }
  close() {
    this.closes++
    this.readyState = 3
    this.emit("close")
  }
}

it.live("bounded pairs preserve packet boundaries and close both ways on overflow", () =>
  Effect.gen(function*() {
    const [a, b] = yield* Transport.pair({ capacity: 2, maxQueuedBytes: 4 })
    yield* a.send("ab")
    yield* a.send("cd")
    assert.equal(yield* b.receive, "ab")
    yield* a.send("é")
    assert.equal(yield* b.receive, "cd")
    assert.equal(yield* b.receive, "é")
    yield* a.send("abc")
    assert.equal((yield* Effect.flip(a.send("é"))).reason, "backpressure")
    assert.equal((yield* Effect.flip(b.receive)).direction, "inbound")
    assert.equal((yield* Effect.flip(a.receive)).direction, "outbound")
    const [x, y] = yield* Transport.pair({ capacity: 1 })
    yield* y.send("one")
    assert.equal((yield* Effect.flip(y.send("two"))).reason, "backpressure")
    assert.equal((yield* Effect.flip(x.send("three"))).reason, "backpressure")
  }), 5000)

it.live("socket ingress bounds count and UTF-8 bytes, rejects what is neither text nor bytes, and wakes waiting readers", () =>
  Effect.gen(function*() {
    for (const [data, reason] of [
      [["a", "b", "c"], "backpressure"], [["é", "🐧"], "backpressure"],
      [[new Blob(["ab"])], "binary"], [[new Uint8Array(5)], "oversized"], [[new Uint8Array(3), new ArrayBuffer(3)], "backpressure"], [["🐧!"], "oversized"]
    ] as const) {
      const socket = new SocketStub()
      const link = yield* Transport.webSocket(socket, { capacity: 2, maxQueuedBytes: 5, maxPacketBytes: 4 })
      for (const payload of data) socket.emit("message", payload)
      const error = yield* Effect.flip(link.receive)
      assert.equal(error.reason, reason)
      assert.equal((yield* Effect.flip(link.send("ok"))).reason, reason)
      yield* link.close
      assert.equal(socket.closes, 1)
      assert.equal(socket.handlers.size, 0)
    }
    const socket = new SocketStub()
    const link = yield* Transport.webSocket(socket)
    const reader = yield* Effect.forkScoped(link.receive, { startImmediately: true })
    socket.close()
    assert.equal((yield* Effect.flip(Fiber.join(reader))).reason, "closed")
  }), 5000)

it.live("bytes cross a socket, a port and a pair as bytes, between texts", () =>
  Effect.gen(function*() {
    const some = Uint8Array.of(0, 7, 255)
    const socket = new SocketStub()
    const link = yield* Transport.webSocket(socket)
    assert.equal(socket.binaryType, "arraybuffer")
    yield* link.send(some)
    assert.deepEqual(socket.sent, [some])
    for (const data of ["a", some.buffer, some]) socket.emit("message", data)
    assert.deepEqual([yield* link.receive, yield* link.receive, yield* link.receive], ["a", some, some])
    const { port1, port2 } = new MessageChannel()
    yield* Effect.addFinalizer(() => Effect.sync(() => port1.close()))
    const ends = [
      yield* Transport.pair(), yield* Effect.all([Transport.port(port1 as never), Transport.port(port2 as never)])
    ] as const
    for (const [a, b] of ends) {
      yield* a.send("a")
      yield* a.send(some)
      assert.deepEqual([yield* b.receive, yield* b.receive], ["a", some])
    }
  }), 5000)

it.live("a socket that the other end closes still delivers what had arrived", () =>
  Effect.gen(function*() {
    const socket = new SocketStub()
    const link = yield* Transport.webSocket(socket)
    socket.emit("message", "one")
    socket.emit("message", "two")
    socket.close()
    assert.equal(yield* link.receive, "one")
    assert.equal(yield* link.receive, "two")
    assert.equal((yield* Effect.flip(link.receive)).reason, "closed")
  }), 5000)

it.live("a pair whose other end closes still delivers what had arrived, and the end that closed reads nothing more", () =>
  Effect.gen(function*() {
    const [a, b] = yield* Transport.pair()
    yield* a.send("one")
    yield* a.send("two")
    yield* b.send("unread")
    yield* a.close
    assert.equal((yield* Effect.flip(a.receive)).reason, "closed")
    assert.equal((yield* Effect.flip(b.send("late"))).reason, "closed")
    assert.equal(yield* b.receive, "one")
    assert.equal(yield* b.receive, "two")
    assert.equal((yield* Effect.flip(b.receive)).reason, "closed")
  }), 5000)

it.effect("WebSocket writes wait for native buffer space, bound concurrency and time out without a late write", () =>
  Effect.gen(function*() {
    const socket = new SocketStub()
    socket.bufferedAmount = 4
    const link = yield* Transport.webSocket(socket, { maxBufferedBytes: 5, maxPacketBytes: 5, drainTimeoutMs: 20 })
    const write = yield* Effect.forkScoped(link.send("é"), { startImmediately: true })
    yield* TestClock.adjust(5)
    assert.deepEqual(socket.sent, [])
    assert.equal((yield* Effect.flip(link.send("x"))).reason, "backpressure")
    socket.bufferedAmount = 3
    yield* TestClock.adjust(5)
    yield* Fiber.join(write)
    assert.deepEqual(socket.sent, ["é"])
    assert.equal((yield* Effect.flip(link.send("123456"))).reason, "oversized")
    const stalled = yield* Effect.forkScoped(link.send("abc"), { startImmediately: true })
    yield* TestClock.adjust(21)
    assert.equal((yield* Effect.flip(Fiber.join(stalled))).reason, "backpressure")
    socket.bufferedAmount = 0
    yield* TestClock.adjust(20)
    yield* link.send("ok")
    assert.deepEqual(socket.sent, ["é", "ok"])
  }), 5000)

it.effect("failed opens and cancelled reads dispose sockets even with a handshake pending", () =>
  Effect.gen(function*() {
    const pending = new SocketStub()
    pending.readyState = 0
    const task = yield* Effect.forkScoped(Transport.webSocket(pending, { openTimeoutMs: 10 }), { startImmediately: true })
    yield* TestClock.adjust(11)
    assert.equal((yield* Effect.flip(Fiber.join(task))).reason, "open")
    assert.equal(pending.closes, 1)
    assert.equal(pending.handlers.size, 0)
    const socket = new SocketStub()
    socket.readyState = 0
    const connecting = yield* Effect.forkScoped(Transport.webSocket(socket), { startImmediately: true })
    yield* Fiber.interrupt(connecting)
    assert.equal(socket.closes, 1)
    const working = new SocketStub()
    yield* Effect.scoped(Transport.webSocket(working))
    assert.equal(working.closes, 1)
    assert.equal(working.handlers.size, 0)
    assert.equal((yield* Effect.flip(Transport.connect("bad url"))).reason, "open")
  }), 5000)
