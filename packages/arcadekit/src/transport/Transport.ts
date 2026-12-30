import * as Cause from "effect/Cause"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Queue from "effect/Queue"
import type * as Scope from "effect/Scope"
import type { Socket } from "effect/socket"
import { capacity } from "../internal/runtime.js"
import { closed, Failure, type Packet, packetOf, pressure, size, type Connection, type Limits } from "./connection.js"

export { Failure, type Connection, type Limits, type Packet } from "./connection.js"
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
    const queue = yield* Queue.dropping<{ packet: Packet; bytes: number }, Failure>(capacity(options.capacity ?? 64))
    let queued = 0
    let failure: Failure | undefined
    return {
      packetLimit,
      get failure() { return failure },
      offer(data: unknown) {
        if (failure) return failure
        const packet = packetOf(data)
        const bytes = size(packet, packetLimit, "inbound")
        if (bytes instanceof Failure) return bytes
        if (queued + bytes > byteLimit || !Queue.offerUnsafe(queue, { packet: packet!, bytes })) {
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

/**
 * A bounded, in-process duplex link. Overflow fails both ends instead of losing a reliable packet. What one end sent before
 * it closed still reaches the other, as over a socket.
 */
export function pair(options: Limits = {}): Effect.Effect<readonly [Connection, Connection], never, Scope.Scope> {
  return Effect.gen(function*() {
    const a = yield* inbox(options), b = yield* inbox(options)
    yield* Effect.addFinalizer(() => Effect.sync(() => {
      a.end(closed())
      b.end(closed())
    }))
    function endpoint(source: typeof a, target: typeof b): Connection {
      return {
        close: Effect.sync(() => {
          source.end(closed())
          target.end(closed(), "keep")
        }),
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
    // A browser hands bytes over as a Blob otherwise, which takes a while to read.
    ;(socket as { binaryType?: string }).binaryType = "arraybuffer"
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
    const send = (packet: Packet) => Effect.suspend(() => {
      if (incoming.failure) return Effect.fail(incoming.failure)
      if (sending) return Effect.fail(pressure("outbound"))
      const bytes = size(packet, incoming.packetLimit, "outbound")
      if (bytes instanceof Failure) return Effect.fail(bytes)
      if (bytes > high) return Effect.fail(pressure("outbound"))
      const write = Effect.try({
        try: () => {
          if (incoming.failure || socket.readyState !== 1) throw incoming.failure ?? closed()
          socket.send(packet as string | Uint8Array<ArrayBuffer>)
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

/** A STUN or TURN server, as `RTCPeerConnection` takes it. */
export interface IceServer {
  readonly urls: string | readonly string[]
  readonly username?: string
  readonly credential?: string
}

/** `maxPacketBytes` defaults to 262,144 on a WebRTC link, the largest message Chromium sends on one. */
export interface PeerOptions extends WebSocketOptions {
  /** STUN or TURN servers. None by default, which connects two machines that can reach each other directly. */
  readonly iceServers?: readonly IceServer[]
  /** How long to collect addresses before the string is handed over. Defaults to 1000. */
  readonly gatherTimeoutMs?: number
}

type Role = "host" | "guest"

const flushTimeoutMs = 1_000

function peerSocket(pc: RTCPeerConnection, role: Role): WebSocketLike {
  const commits = pc.createDataChannel("commits", { negotiated: true, id: 0 })
  const frames = pc.createDataChannel("frames", { negotiated: true, id: 1, ordered: false })
  const channels = [commits, frames]
  for (const channel of channels) channel.binaryType = "arraybuffer"
  const [outgoing, incoming] = role === "host" ? [commits, frames] : [frames, commits]
  const events = new EventTarget()
  let readyState = 0
  let flushing: ReturnType<typeof setTimeout> | undefined
  function finish() {
    if (readyState === 3) return
    readyState = 3
    clearTimeout(flushing)
    globalThis.removeEventListener?.("pagehide", close)
    pc.close()
    events.dispatchEvent(new Event("close"))
  }
  function close() {
    if (readyState >= 2) return
    if (readyState === 0 || pc.connectionState === "failed") return finish()
    readyState = 2
    // Closing the peer connection drops what is still queued. Closing a channel sends it first.
    for (const channel of channels) channel.close()
    flushing = setTimeout(finish, flushTimeoutMs)
  }
  for (const channel of channels) {
    channel.addEventListener("open", () => {
      if (readyState !== 0 || channels.some(other => other.readyState !== "open")) return
      readyState = 1
      events.dispatchEvent(new Event("open"))
    })
    // The channels close one after the other, and commits may still arrive after the first.
    channel.addEventListener("close", () => {
      if (channels.every(other => other.readyState === "closed")) finish()
    })
  }
  incoming.addEventListener("message", ({ data }) => events.dispatchEvent(new MessageEvent("message", { data })))
  // A peer that vanishes closes no channel. This is the only sign of it.
  pc.addEventListener("connectionstatechange", () => {
    if (pc.connectionState === "failed") events.dispatchEvent(new Event("error"))
  })
  // A tab that closes says nothing to the other end by itself.
  globalThis.addEventListener?.("pagehide", close)
  return {
    get readyState() { return readyState },
    get bufferedAmount() { return outgoing.readyState === "open" ? outgoing.bufferedAmount : 0 },
    addEventListener: (type, listener, options) => events.addEventListener(type, listener, options),
    removeEventListener: (type, listener) => events.removeEventListener(type, listener),
    send(data) {
      if (outgoing.readyState === "open") outgoing.send(data as never)
    },
    close
  }
}

const signalling = <A>(step: () => Promise<A>) =>
  Effect.tryPromise({ try: step, catch: cause => new Failure({ reason: "open", cause }) })

const describe = (pc: RTCPeerConnection) => signalling(() => pc.setLocalDescription())

function gather(pc: RTCPeerConnection, gatherTimeoutMs = 1_000) {
  return Effect.gen(function*() {
    // A browser may never report that it is done, so the wait is bounded.
    yield* Effect.callback<void>(resume => {
      const check = () => { if (pc.iceGatheringState === "complete") resume(Effect.void) }
      pc.addEventListener("icegatheringstatechange", check)
      check()
      return Effect.sync(() => pc.removeEventListener("icegatheringstatechange", check))
    }).pipe(Effect.timeoutOption(gatherTimeoutMs))
    return yield* signalling(async () => btoa(pc.localDescription!.sdp))
  })
}

const learn = (pc: RTCPeerConnection, type: "offer" | "answer", text: string) =>
  signalling(async () => pc.setRemoteDescription({ type, sdp: atob(text) }))

function peer<E, R>(
  role: Role, options: PeerOptions,
  begin: (pc: RTCPeerConnection) => Effect.Effect<void, Failure>,
  prepare: (pc: RTCPeerConnection) => Effect.Effect<Effect.Effect<void, Failure | E, R>, Failure | E, R>
): Effect.Effect<Connection, Failure | E, R | Scope.Scope> {
  return Effect.acquireRelease(
    Effect.try({
      try: () => {
        const pc = new RTCPeerConnection({ iceServers: (options.iceServers ?? []) as RTCIceServer[] })
        return { pc, socket: peerSocket(pc, role) }
      },
      catch: cause => new Failure({ reason: "open", cause })
    }),
    ({ socket }) => Effect.sync(() => socket.close())
  ).pipe(
    Effect.tap(({ pc, socket }) => Effect.onError(begin(pc), () => Effect.sync(() => socket.close()))),
    // Now and then Chromium makes a connection that refuses every description. Only another connection helps.
    Effect.retry({ times: 2 }),
    Effect.flatMap(({ pc, socket }) => Effect.gen(function*() {
      const letOtherEndSend = yield* prepare(pc)
      const listen = webSocket(socket, { maxPacketBytes: 262_144, ...options })
      const [connection] = yield* Effect.all([listen, letOtherEndSend], { concurrency: "unbounded" })
      return connection
    }).pipe(Effect.onError(() => Effect.sync(() => socket.close()))))
  )
}

/**
 * Host a direct WebRTC link to another browser. `exchange` carries the invite to the other player by any means, and
 * answers with the string that `accept` made there. Each string is one line of text and serves one link.
 *
 * What this end sends arrives in order. What the guest sends all arrives, but in any order, which suits the frames of
 * a match and not a protocol like `multiplex`. The library waits for `exchange` as long as it takes.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function invite<E = never, R = never>(
  exchange: (invite: string) => Effect.Effect<string, E, R>, options: PeerOptions = {}
): Effect.Effect<Connection, Failure | E, R | Scope.Scope> {
  return peer("host", options, describe, pc => gather(pc, options.gatherTimeoutMs).pipe(
    Effect.flatMap(exchange),
    Effect.map(answer => learn(pc, "answer", answer))
  ))
}

/**
 * Join the browser that made the invite. `reply` carries the answer back to it.
 *
 * `openTimeoutMs` counts from the moment `reply` starts, so raise it when a person carries the answer by hand.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function accept<E = never, R = never>(
  invite: string, reply: (answer: string) => Effect.Effect<void, E, R>, options: PeerOptions = {}
): Effect.Effect<Connection, Failure | E, R | Scope.Scope> {
  return peer(
    "guest", options,
    pc => Effect.andThen(learn(pc, "offer", invite), describe(pc)),
    pc => Effect.map(gather(pc, options.gatherTimeoutMs), reply)
  )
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
 * A connection over a `MessagePort`, which is how a worker serves or joins a session without a network. The same packets
 * cross it as a WebSocket and a test link.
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
      send: (packet: Packet) => Effect.suspend(() => {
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
