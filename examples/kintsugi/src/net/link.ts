import { Clock, Effect, Queue, type Scope } from "effect"
import { Transport } from "arcadekit/transport"

/** What the pretend network does to every packet. The page changes it while a match runs. */
export interface Weather {
  /** One way, in milliseconds. */
  delay: number
  /** Up to this many milliseconds more, different for every packet. */
  jitter: number
  /** How long the last packets took, smoothed. The network writes it. */
  felt: number
}

/** Milliseconds on a clock that never jumps, unlike the one on the wall. */
export const instant = Effect.map(Clock.monotonicTimeNanos, nanos => Number(nanos) / 1e6)

/** Hold back what a connection sends. Packets keep their order, as on a WebSocket. */
function slow(connection: Transport.Connection, weather: Weather): Effect.Effect<Transport.Connection, never, Scope.Scope> {
  return Effect.gen(function* () {
    const road = yield* Queue.unbounded<{ readonly packet: string; readonly sent: number; readonly due: number }>()
    const deliver = Effect.gen(function* () {
      const { packet, sent, due } = yield* Queue.take(road)
      const wait = due - (yield* instant)
      if (wait > 0) yield* Effect.sleep(wait)
      weather.felt += ((yield* instant) - sent - weather.felt) * 0.05
      yield* connection.send(packet)
    })
    yield* Effect.forkScoped(Effect.ignore(Effect.forever(deliver)))
    return {
      receive: connection.receive,
      close: connection.close,
      send: packet => Effect.gen(function* () {
        const sent = yield* instant
        yield* Queue.offer(road, { packet, sent, due: sent + weather.delay + Math.random() * weather.jitter })
      })
    }
  })
}

/** Two ends of one cable inside this page, slowed in both directions. */
export const cable = Effect.fn(function* (weather: Weather) {
  const [client, server] = yield* Transport.pair({ capacity: 512 })
  return { client: yield* slow(client, weather), server: yield* slow(server, weather) }
})
