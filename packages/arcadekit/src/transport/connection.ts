import * as Data from "effect/Data"
import type * as Effect from "effect/Effect"

/**
 * One reader and one writer, in parallel. Each successful send accepts one text packet. Packets arrive in order, except
 * those from the guest of a WebRTC link.
 */
export interface Connection {
  readonly receive: Effect.Effect<string, Failure>
  readonly send: (packet: string) => Effect.Effect<void, Failure>
  readonly close: Effect.Effect<void>
}

export class Failure extends Data.TaggedError("TransportFailure")<{
  readonly reason: "closed" | "open" | "io" | "binary" | "oversized" | "backpressure" | "protocol"
  readonly direction?: "inbound" | "outbound"
  readonly cause?: unknown
}> {}

export interface Limits {
  /** UTF-8 bytes per packet in either direction. Defaults to 1 MiB. */
  readonly maxPacketBytes?: number
  /** Pending inbound packets. Defaults to 64. */
  readonly capacity?: number
  /** Total pending inbound bytes. Defaults to 2 MiB. */
  readonly maxQueuedBytes?: number
}

const encoder = new TextEncoder()
export const closed = () => new Failure({ reason: "closed" })
export const pressure = (direction: "inbound" | "outbound") => new Failure({ reason: "backpressure", direction })

export function size(packet: unknown, limit: number, direction: "inbound" | "outbound") {
  if (typeof packet !== "string") return new Failure({ reason: "binary", direction })
  const bytes = packet.length > limit ? packet.length : encoder.encode(packet).byteLength
  return bytes > limit ? new Failure({ reason: "oversized", direction }) : bytes
}
