import * as Data from "effect/Data"
import * as Effect from "effect/Effect"

/** What one packet holds: text, or bytes that nobody writes to again. It arrives as what it was sent as. */
export type Packet = string | Uint8Array

/**
 * One reader and one writer, in parallel. Each successful send accepts one packet. Packets arrive in order, except those
 * from the guest of a WebRTC link.
 */
export interface Connection {
  readonly receive: Effect.Effect<Packet, Failure>
  readonly send: (packet: Packet) => Effect.Effect<void, Failure>
  readonly close: Effect.Effect<void>
}

/** `binary` is a packet that is neither text nor bytes, or bytes where only text makes sense. */
export class Failure extends Data.TaggedError("TransportFailure")<{
  readonly reason: "closed" | "open" | "io" | "binary" | "oversized" | "backpressure" | "protocol"
  readonly direction?: "inbound" | "outbound"
  readonly cause?: unknown
}> {}

export interface Limits {
  /** Bytes per packet in either direction, where text counts as UTF-8. Defaults to 1 MiB. */
  readonly maxPacketBytes?: number
  /** Pending inbound packets. Defaults to 64. */
  readonly capacity?: number
  /** Total pending inbound bytes. Defaults to 2 MiB. */
  readonly maxQueuedBytes?: number
}

const encoder = new TextEncoder()
export const closed = () => new Failure({ reason: "closed" })
/**
 * Send a packet to the host of a match. A link that has closed is no failure here, because the packets that are still to
 * be read may say why it did, and whoever reads them fails behind the last one.
 */
export const say = (connection: Connection, packet: Packet): Effect.Effect<void, Failure> =>
  Effect.catchIf(connection.send(packet), ({ reason }) => reason === "closed", () => Effect.void)
/** The next packet of a link that carries only text. */
export const listen = (connection: Connection): Effect.Effect<string, Failure> => Effect.flatMap(connection.receive, packet =>
  typeof packet === "string" ? Effect.succeed(packet) : Effect.fail(new Failure({ reason: "binary", direction: "inbound" })))
export const pressure = (direction: "inbound" | "outbound") => new Failure({ reason: "backpressure", direction })

/** What a socket or a port handed over, as a packet. Nothing, when it is neither text nor bytes. */
export const packetOf = (data: unknown): Packet | undefined =>
  typeof data === "string" || data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : undefined

export function size(packet: unknown, limit: number, direction: "inbound" | "outbound") {
  if (typeof packet !== "string" && !(packet instanceof Uint8Array)) return new Failure({ reason: "binary", direction })
  const bytes = packet.length > limit || typeof packet !== "string" ? packet.length : encoder.encode(packet).byteLength
  return bytes > limit ? new Failure({ reason: "oversized", direction }) : bytes
}
