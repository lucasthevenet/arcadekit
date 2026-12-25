import * as Cause from "effect/Cause"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Queue from "effect/Queue"
import type * as Scope from "effect/Scope"
import type { Socket } from "effect/socket"
import { capacity } from "../internal/runtime.js"
import { closed, Failure, pressure, size, type Connection, type Limits } from "./connection.js"

export { Failure, type Connection, type Limits } from "./connection.js"
export { multiplex } from "./multiplex.js"

export interface WebSocketOptions extends Limits {
  /** Upper bound on bufferedAmount plus the next packet. Defaults to 2 MiB. */
  readonly maxBufferedBytes?: number
  readonly openTimeoutMs?: number
  readonly drainTimeoutMs?: number
}

export interface WebSocketLike extends Socket.WebSocketLike {
  readonly bufferedAmount: number
}

function inbox(options: Limits) {
  return Effect.gen(function*() {
    const packetLimit = capacity(options.maxPacketBytes ?? 1_048_576)
    const byteLimit = capacity(options.maxQueuedBytes ?? 2_097_152)
    const queue = yield* Queue.dropping<{ packet: string; bytes: number }, Failure>(capacity(options.capacity ?? 64))
    let queued = 0
    let failure: Failure | undefined
    return {
      packetLimit,
      get failure() { return failure },
      offer(packet: unknown) {
        if (failure) return failure
        const bytes = size(packet, packetLimit, "inbound")
        if (bytes instanceof Failure) return bytes
        if (queued + bytes > byteLimit || !Queue.offerUnsafe(queue, { packet: packet as string, bytes })) {
          return pressure("inbound")
        }
        queued += bytes
      },
      receive: Effect.map(Queue.take(queue), item => {
        queued -= item.bytes
        return item.packet
      }),
      end(error: Failure, unread: "keep" | "drop" = "drop") {
        if (failure) return
        failure = error
        Queue.failCauseUnsafe(queue, Cause.fail(error))
        if (unread === "drop") Queue.shutdownUnsafe(queue)
      }
    }
  })
}

/** A bounded, in-process duplex link. Overflow fails both ends instead of losing a reliable packet. */
export function pair(options: Limits = {}): Effect.Effect<readonly [Connection, Connection], never, Scope.Scope> {
  return Effect.gen(function*() {
    const a = yield* inbox(options), b = yield* inbox(options)
    const close = Effect.sync(() => {
      a.end(closed())
      b.end(closed())
    })
    yield* Effect.addFinalizer(() => close)
    function endpoint(source: typeof a, target: typeof b): Connection {
      return {
        close,
        receive: source.receive,
        send: packet => Effect.suspend(() => {
          if (source.failure) return Effect.fail(source.failure)
          const error = target.offer(packet)
          if (!error) return Effect.void
          const failure = new Failure({ reason: error.reason, direction: "outbound" })
          source.end(failure)
          target.end(error)
          return Effect.fail(failure)
        })
      }
    }
    return [endpoint(a, b), endpoint(b, a)] as const
  })
}

function bind(acquire: () => WebSocketLike, options: WebSocketOptions) {
  return Effect.gen(function*() {
    const incoming = yield* inbox(options)
    const high = capacity(options.maxBufferedBytes ?? 2_097_152)
    const openTimeout = capacity(options.openTimeoutMs ?? 10_000)
    const drainTimeout = capacity(options.drainTimeoutMs ?? 2_000)
    const ready = Deferred.makeUnsafe<void, Failure>()
    const socket = yield* Effect.try({ try: acquire, catch: cause => new Failure({ reason: "open", cause }) })
    function end(error: Failure, unread?: "keep") {
      if (incoming.failure) return
      incoming.end(error, unread)
      Deferred.doneUnsafe(ready, Effect.fail(error))
      socket.removeEventListener("open", onOpen)
      socket.removeEventListener("message", onMessage)
      // Node ws can emit an error asynchronously when cancelled during the handshake.
      if (socket.readyState === 3) cleanup()
      else if (socket.readyState < 2) {
        try { socket.close(error.reason === "closed" ? 1000 : 4000, error.reason) }
        catch { cleanup() }
      }
    }
    function cleanup() {
      socket.removeEventListener("error", onError)
      socket.removeEventListener("close", onClose)
    }
    function onOpen() { Deferred.doneUnsafe(ready, Effect.void) }
    function onClose() { cleanup(); end(closed(), "keep") }
    function onError(event: Socket.WebSocketEvent) {
      end(new Failure({ reason: socket.readyState === 0 ? "open" : "io", cause: event }))
    }
    function onMessage(event: Socket.WebSocketEvent) {
      const error = incoming.offer(event.data)
      if (error) end(error)
    }
    socket.addEventListener("open", onOpen)
    socket.addEventListener("close", onClose)
    socket.addEventListener("error", onError)
    socket.addEventListener("message", onMessage)
    if (socket.readyState === 1) onOpen()
    else if (socket.readyState !== 0) end(closed())

    let sending = false
    const send = (packet: string) => Effect.suspend(() => {
      if (incoming.failure) return Effect.fail(incoming.failure)
      if (sending) return Effect.fail(pressure("outbound"))
      const bytes = size(packet, incoming.packetLimit, "outbound")
      if (bytes instanceof Failure) return Effect.fail(bytes)
      if (bytes > high) return Effect.fail(pressure("outbound"))
      const write = Effect.try({
        try: () => {
          if (incoming.failure || socket.readyState !== 1) throw incoming.failure ?? closed()
          socket.send(packet)
        },
        catch: cause => cause instanceof Failure ? cause : new Failure({ reason: "io", cause })
      })
      if (socket.bufferedAmount + bytes <= high) return write
      sending = true
      // WebSocket has no drain event. Only the connection's writer waits for buffer space.
      return Effect.gen(function*() {
        while (!incoming.failure && socket.bufferedAmount + bytes > high) yield* Effect.sleep(4)
        yield* write
      }).pipe(
        Effect.timeoutOrElse({ duration: drainTimeout, orElse: () => Effect.fail(pressure("outbound")) }),
        Effect.ensuring(Effect.sync(() => { sending = false }))
      )
    })
    const connection: Connection = { receive: incoming.receive, send, close: Effect.sync(() => end(closed())) }
    return {
      connection,
      opened: Deferred.await(ready).pipe(Effect.timeoutOrElse({
        duration: openTimeout, orElse: () => Effect.fail(new Failure({ reason: "open" }))
      }))
    }
  }).pipe(
    setup => Effect.acquireRelease(setup, link => link.connection.close),
    Effect.flatMap(({ connection, opened }) => opened.pipe(
      Effect.onError(() => connection.close), Effect.as(connection)
    ))
  )
}

/** Own an accepted or connecting WebSocket until the enclosing scope closes. */
export function webSocket(socket: WebSocketLike, options: WebSocketOptions = {}) {
  return bind(() => socket, options)
}

/** Dial using the runtime's WebSocket constructor. */
export function connect(url: string | URL, options: WebSocketOptions & { readonly protocols?: string | string[] } = {}) {
  return bind(() => new globalThis.WebSocket(url, options.protocols), options)
}

/** What a `MessagePort` of any runtime offers. A worker and its host each hold one end. */
export interface PortLike {
  postMessage(message: unknown): void
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void
  removeEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void
  start?(): void
  close?(): void
}

/**
 * A connection over a `MessagePort`, which is how a worker serves or joins a session without a network. Only text
 * packets cross it, so the same wire codec answers for a worker, a WebSocket and a test link.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function port(target: PortLike, options: Limits = {}): Effect.Effect<Connection, never, Scope.Scope> {
  return Effect.gen(function*() {
    const box = yield* inbox(options)
    const listener = (event: { readonly data: unknown }) => {
      const error = box.offer(event.data)
      if (error) box.end(error)
    }
    target.addEventListener("message", listener)
    target.start?.()
    const close = Effect.sync(() => {
      target.removeEventListener("message", listener)
      box.end(closed())
    })
    yield* Effect.addFinalizer(() => close)
    return {
      close,
      receive: box.receive,
      send: (packet: string) => Effect.suspend(() => {
        if (box.failure) return Effect.fail(box.failure)
        const bytes = size(packet, box.packetLimit, "outbound")
        if (bytes instanceof Failure) return Effect.fail(bytes)
        try {
          target.postMessage(packet)
        } catch (cause) {
          const failure = new Failure({ reason: "io", direction: "outbound", cause })
          box.end(failure)
          return Effect.fail(failure)
        }
        return Effect.void
      })
    }
  })
}
