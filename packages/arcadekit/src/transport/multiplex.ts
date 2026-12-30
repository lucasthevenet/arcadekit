import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Queue from "effect/Queue"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import { closed, Failure, listen, type Packet, pressure, size, type Connection } from "./connection.js"

const Hello = Schema.TaggedStruct("Hello", { version: Schema.Literal(2), names: Schema.Array(Schema.String) })
const Frame = Schema.Union([
  Schema.TaggedStruct("Data", { route: Schema.Int, payload: Schema.String }),
  Schema.TaggedStruct("Close", { route: Schema.Int, reason: Schema.Literals(["closed", "backpressure"]) })
])
const strict = { onExcessProperty: "error" } as const
const hello = Schema.decodeUnknownSync(Schema.fromJsonString(Hello), strict)
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Frame), strict)
const protocol = () => new Failure({ reason: "protocol" })

const packetBytes = 1_048_576
/** The number of the route is in front of bytes. Text is in a frame of its own. */
const head = 2
function framed(route: number, payload: Uint8Array): Uint8Array {
  const all = new Uint8Array(head + payload.length)
  all[0] = route >> 8
  all[1] = route & 0xff
  all.set(payload, head)
  return all
}

interface Item { readonly packet: Packet; readonly bytes: number }
interface Budget { count: number; bytes: number }
const budget = (): Budget => ({ count: 0, bytes: 0 })

function buffer(total: Budget) {
  const items: Item[] = []
  let bytes = 0
  function take() {
    const item = items.shift()
    if (item) {
      total.count--
      total.bytes -= item.bytes
      bytes -= item.bytes
    }
    return item
  }
  return {
    get pending() { return items.length > 0 },
    offer(item: Item) {
      if (items.length >= 64 || bytes + item.bytes > 2_097_152 ||
        total.count >= 256 || total.bytes + item.bytes > 8_388_608) return false
      items.push(item)
      bytes += item.bytes
      total.count++
      total.bytes += item.bytes
      return true
    },
    take,
    clear() { while (items.length) take() }
  }
}

function handshake(connection: Connection, names: readonly string[]) {
  return Effect.gen(function*() {
    if (!Array.isArray(names) || !names.length || new Set(names).size !== names.length ||
      names.length > 0xffff || names.some(n => typeof n !== "string" || !n.trim())) return yield* Effect.fail(protocol())
    const text = JSON.stringify({ _tag: "Hello", version: 2, names })
    if (size(text, 4096, "outbound") instanceof Failure) return yield* Effect.fail(protocol())
    yield* connection.send(text)
    const raw = yield* Effect.catchTag(listen(connection), "TransportFailure", error => Effect.fail(error.reason === "binary" ? protocol() : error))
    if (size(raw, 4096, "inbound") instanceof Failure) return yield* Effect.fail(protocol())
    const peer = yield* Effect.try({ try: () => hello(raw), catch: protocol })
    if (peer.names.length !== names.length || names.some((name, i) => peer.names[i] !== name)) {
      return yield* Effect.fail(protocol())
    }
  }).pipe(Effect.timeoutOrElse({ duration: 5000, orElse: () => Effect.fail(protocol()) }))
}

/**
 * Split a connection once, before starting the protocols. Both peers must supply
 * the same ordered names. Acquire the endpoints in the connection's scope.
 * Closing one route leaves its siblings open. A closed name cannot be reopened.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function multiplex<const Names extends readonly [string, ...string[]]>(
  connection: Connection, names: Names
): Effect.Effect<{ readonly [N in Names[number]]: Connection }, Failure, Scope.Scope> {
  return Effect.gen(function*() {
    const labels = [...names]
    yield* handshake(connection, labels)
    const ready = yield* Queue.dropping<number>(labels.length)
    const inbound = budget(), outbound = budget()
    const routes = yield* Effect.forEach(labels, (_, route) => Effect.gen(function*() {
      const wake = yield* Queue.dropping<void, Failure>(1)
      const input = buffer(inbound), output = buffer(outbound)
      let scheduled = false
      let failure: Failure | undefined
      let close: "closed" | "backpressure" | undefined

      // One token per route. A busy route rejoins the tail after each packet.
      function schedule() {
        if (scheduled) return
        scheduled = true
        Queue.offerUnsafe(ready, route)
      }
      function end(error: Failure, origin: "local" | "peer" | "connection") {
        if (origin !== "local" || error.reason !== "closed") output.clear()
        if (origin === "connection") close = undefined
        if (origin !== "peer" || error.reason !== "closed") input.clear()
        if (failure) return
        failure = error
        Queue.failCauseUnsafe(wake, Cause.fail(error))
        if (origin === "local") {
          close = error.reason === "backpressure" ? "backpressure" : "closed"
          schedule()
        }
      }
      const receive: Connection["receive"] = Effect.suspend(() => {
        const item = input.take()
        if (item) return Effect.succeed(item.packet)
        if (failure) return Effect.fail(failure)
        return Effect.andThen(Queue.take(wake), receive)
      })
      const endpoint: Connection = {
        receive,
        close: Effect.sync(() => end(closed(), "local")),
        send: payload => Effect.suspend(() => {
          if (failure) return Effect.fail(failure)
          const own = size(payload, packetBytes, "outbound")
          if (own instanceof Failure) return Effect.fail(own)
          const packet = typeof payload === "string" ? JSON.stringify({ _tag: "Data", route, payload }) : framed(route, payload)
          const bytes = size(packet, packetBytes, "outbound")
          if (bytes instanceof Failure) return Effect.fail(bytes)
          if (!output.offer({ packet, bytes })) {
            const error = pressure("outbound")
            end(error, "local")
            return Effect.fail(error)
          }
          schedule()
          return Effect.void
        })
      }
      return {
        endpoint,
        accept(frame: Uint8Array | typeof Frame.Type, bytes: number) {
          if (failure) return
          if (!(frame instanceof Uint8Array) && frame._tag === "Close") {
            end(frame.reason === "closed" ? closed() : pressure("outbound"), "peer")
          } else if (input.offer({ packet: frame instanceof Uint8Array ? frame : frame.payload, bytes })) {
            Queue.offerUnsafe(wake, undefined)
          } else end(pressure("inbound"), "local")
        },
        next() {
          scheduled = false
          const item = output.take()
          if (item) {
            if (output.pending || close) schedule()
            return item.packet
          }
          if (close) {
            const reason = close
            close = undefined
            return JSON.stringify({ _tag: "Close", route, reason })
          }
        },
        stop(error: Failure) { end(error, "connection") }
      }
    }))
    const read = Effect.forever(Effect.gen(function*() {
      const packet = yield* connection.receive
      const bytes = size(packet, packetBytes, "inbound")
      if (bytes instanceof Failure) return yield* Effect.fail(bytes)
      if (typeof packet !== "string" && packet.length < head) return yield* Effect.fail(protocol())
      const frame = typeof packet === "string" ? yield* Effect.try({ try: () => decode(packet), catch: protocol }) : packet.subarray(head)
      const target = routes[typeof packet === "string" ? (frame as typeof Frame.Type).route : packet[0]! << 8 | packet[1]!]
      if (!target) return yield* Effect.fail(protocol())
      target.accept(frame, bytes)
    }))
    const write = Effect.forever(Effect.gen(function*() {
      const route = yield* Queue.take(ready)
      const packet = routes[route]!.next()
      if (packet !== undefined) yield* connection.send(packet)
    }))
    function stop(error: Failure) {
      return Effect.suspend(() => {
        for (const route of routes) route.stop(error)
        return connection.close
      })
    }
    yield* Effect.addFinalizer(() => stop(closed()))
    yield* Effect.forkScoped(Effect.raceFirst(read, write).pipe(Effect.catch(stop)))
    return Object.freeze(Object.fromEntries(labels.map((name, i) => [name, routes[i]!.endpoint]))) as {
      readonly [N in Names[number]]: Connection
    }
  }).pipe(Effect.onError(() => connection.close))
}
