/** Byte and packet counters for a transport link, shared by both profilers. Payloads are never retained. */
import * as Effect from "effect/Effect"
import type { Transport } from "arcadekit/transport"

const encoder = new TextEncoder()

export function counters() {
  let sentPackets = 0, receivedPackets = 0, sentBytes = 0, receivedBytes = 0, backpressure = 0
  return {
    packet(direction: "sent" | "received", packet: Transport.Packet) {
      const bytes = typeof packet === "string" ? encoder.encode(packet).byteLength : packet.byteLength
      if (direction === "sent") {
        sentPackets++
        sentBytes += bytes
      } else {
        receivedPackets++
        receivedBytes += bytes
      }
    },
    pressure() { backpressure++ },
    read: () => ({ sentPackets, receivedPackets, sentBytes, receivedBytes, backpressure }),
    reset() { sentPackets = receivedPackets = sentBytes = receivedBytes = backpressure = 0 }
  }
}

/** Wrap a link so that every accepted packet and every backpressure failure is counted. */
export const measuring = (tally: ReturnType<typeof counters>) => (
  connection: Transport.Connection
): Transport.Connection => {
  const observe = <A>(effect: Effect.Effect<A, Transport.Failure>) =>
    Effect.tapError(effect, error => Effect.sync(() => {
      if (error.reason === "backpressure") tally.pressure()
    }))
  return {
    receive: Effect.tap(observe(connection.receive), packet => Effect.sync(() => tally.packet("received", packet))),
    send: packet => Effect.tap(observe(connection.send(packet)), () => Effect.sync(() => tally.packet("sent", packet))),
    close: connection.close
  }
}
