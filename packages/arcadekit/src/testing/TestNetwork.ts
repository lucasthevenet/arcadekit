import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Queue from "effect/Queue"
import type * as Scope from "effect/Scope"
import { capacity } from "../internal/runtime.js"
import * as Transport from "../transport/Transport.js"

export interface Profile {
  /** One-way ticks. Jitter adds a uniform integer in [-jitter, jitter], clamped at zero. */
  readonly latency?: number
  readonly jitter?: number
  /** Probabilities in [0, 1]. Loss is applied before duplication. */
  readonly loss?: number
  readonly duplicate?: number
  /** Allow shorter delays to overtake earlier packets. */
  readonly reorder?: boolean
}

export interface Options extends Profile, Transport.Limits {
  readonly seed?: number
  /** Client to server overrides. */
  readonly upstream?: Profile
  /** Server to client overrides. */
  readonly downstream?: Profile
}

export interface Stats {
  readonly sent: number
  readonly delivered: number
  readonly lost: number
  readonly duplicated: number
  readonly inFlight: number
  readonly queued: number
  readonly pendingBytes: number
}

export interface Endpoint extends Transport.Connection {
  /** Consume everything already delivered without waiting. Use instead of a concurrent reader. */
  readonly drain: Effect.Effect<readonly string[], Transport.Failure>
}

export interface Link {
  readonly client: Endpoint
  readonly server: Endpoint
  readonly tick: number
  readonly closed: boolean
  readonly partitioned: boolean
  readonly upstream: Stats
  readonly downstream: Stats
  /** Advance the link clock and return the number of packets delivered in both directions. */
  advance(ticks?: number): number
  /** Drop packets in transit and all new traffic until the partition ends. */
  partition(active: boolean): void
  /** Replace the fault profile of new traffic in both directions. Packets in flight keep their schedule. */
  shape(options: Pick<Options, keyof Profile | "upstream" | "downstream">): void
}

type Packet = { readonly text: string; readonly bytes: number; readonly due: number }

function faults(profile: Profile) {
  const { latency = 0, jitter = 0, loss = 0, duplicate = 0, reorder = false } = profile
  if (![latency, jitter].every(n => Number.isSafeInteger(n) && n >= 0) || !Number.isSafeInteger(latency + 2 * jitter)) {
    throw new RangeError("Expected nonnegative latency and jitter in whole ticks")
  }
  if (![loss, duplicate].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) {
    throw new RangeError("Expected probabilities in [0, 1]")
  }
  return { latency, jitter, loss, duplicate, reorder }
}

function path(seed: number, queue: Queue.Queue<Packet, Transport.Failure>,
  limit: number, byteLimit: number, packetLimit: number) {
  // Independent streams keep an extra ACK from changing the reverse path's fault schedule.
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 0x1_0000_0000
  const encoder = new TextEncoder()
  const pending: Packet[] = []
  let sent = 0, lost = 0, duplicated = 0, delivered = 0, queued = 0, pendingBytes = 0
  let failure: Transport.Failure | undefined
  /** The other end has closed. What it sent before is still on its way, and only then this path ends. */
  let ending: Transport.Failure | undefined
  let cut = false
  let profile = faults({})
  function stats(): Stats {
    return { sent, lost, duplicated, delivered, queued, pendingBytes, inFlight: pending.length }
  }
  function submit(text: string, tick: number, offline: boolean) {
    if (typeof text !== "string") return new Transport.Failure({ reason: "binary", direction: "outbound" })
    const bytes = text.length > packetLimit ? text.length : encoder.encode(text).length
    if (bytes > packetLimit) return new Transport.Failure({ reason: "oversized", direction: "outbound" })
    const { latency, jitter, loss, duplicate, reorder } = profile
    if (offline || random() < loss) {
      sent++
      lost++
      return
    }
    const copies = random() < duplicate ? 2 : 1
    if (pending.length + queued + copies > limit || pendingBytes + bytes * copies > byteLimit) {
      return new Transport.Failure({ reason: "backpressure", direction: "outbound" })
    }
    if (!Number.isSafeInteger(tick + latency + jitter)) throw new RangeError("Delivery tick overflow")
    sent++
    duplicated += copies - 1
    pendingBytes += bytes * copies
    for (let i = 0; i < copies; i++) {
      const delay = Math.max(0, latency + Math.floor(random() * (2 * jitter + 1)) - jitter)
      const due = reorder ? tick + delay : Math.max(tick + delay, pending.at(-1)?.due ?? 0)
      // Keep insertion order for equal delivery times.
      let j = pending.length
      while (j > 0 && pending[j - 1]!.due > due) j--
      pending.splice(j, 0, { text, bytes, due })
    }
    deliver(tick)
  }
  function deliver(tick: number) {
    let count = 0
    for (const packet of pending) {
      if (packet.due > tick) break
      queued++
      delivered++
      count++
      Queue.offerUnsafe(queue, packet)
    }
    if (count) pending.splice(0, count)
    if (ending && pending.length === 0) end(ending)
    return count
  }
  function end(error: Transport.Failure) {
    if (failure) return
    failure = error
    Queue.failCauseUnsafe(queue, Cause.fail(error))
  }
  function consume(packet: Packet) {
    if (!cut) {
      queued--
      pendingBytes -= packet.bytes
    }
    return packet.text
  }
  return {
    submit, stats, deliver,
    get failure() { return failure },
    shape(next: ReturnType<typeof faults>) { profile = next },
    receive: Effect.map(Queue.take(queue), consume),
    drain: Effect.suspend(() => {
      const packets: string[] = []
      while (true) {
        const item = Queue.takeUnsafe(queue)
        if (!item || Exit.isFailure(item)) break
        packets.push(consume(item.value))
      }
      return failure && packets.length === 0 ? Effect.fail(failure) : Effect.succeed(packets)
    }),
    discard() {
      lost += pending.length
      for (const packet of pending) pendingBytes -= packet.bytes
      pending.length = 0
    },
    /** The sender has closed, so this path ends behind the last packet on it. */
    finish(error: Transport.Failure) {
      if (pending.length === 0) end(error)
      else ending ??= error
    },
    /** End the path now, with everything on it. */
    close(error: Transport.Failure) {
      if (cut) return
      cut = true
      pending.length = queued = pendingBytes = 0
      end(error)
      Queue.shutdownUnsafe(queue)
    }
  }
}

/** A scoped duplex transport with an explicit clock. Buffers include both scheduled and unread packets. */
export function pair(options: Options = {}): Effect.Effect<Link, never, Scope.Scope> {
  return Effect.gen(function*() {
    const seed = options.seed ?? 0
    if ((seed >>> 0) !== seed) throw new RangeError("Expected a uint32 network seed")
    const limit = capacity(options.capacity ?? 64)
    const bytes = capacity(options.maxQueuedBytes ?? 2_097_152)
    const packet = capacity(options.maxPacketBytes ?? 1_048_576)
    const make = (stream: number) =>
      Effect.map(Queue.dropping<Packet, Transport.Failure>(limit), queue => path(stream, queue, limit, bytes, packet))
    const up = yield* make(seed)
    const down = yield* make(seed ^ 0x9e3779b9)
    // Validate both directions before either changes.
    function shape(next: Pick<Options, keyof Profile | "upstream" | "downstream">) {
      const upstream = faults({ ...next, ...next.upstream }), downstream = faults({ ...next, ...next.downstream })
      up.shape(upstream)
      down.shape(downstream)
    }
    shape(options)
    let tick = 0, closed = false, partitioned = false
    const gone = () => new Transport.Failure({ reason: "closed" })
    yield* Effect.addFinalizer(() => Effect.sync(() => {
      closed = true
      up.close(gone())
      down.close(gone())
    }))
    function endpoint(outgoing: typeof up, incoming: typeof up): Endpoint {
      return {
        receive: incoming.receive, drain: incoming.drain,
        close: Effect.sync(() => {
          if (incoming.failure) return
          closed = true
          incoming.close(gone())
          outgoing.finish(gone())
        }),
        send: text => Effect.suspend(() => {
          if (incoming.failure) return Effect.fail(incoming.failure)
          // The other end has closed, and this one does not know it yet.
          if (outgoing.failure) return Effect.void
          const error = outgoing.submit(text, tick, partitioned)
          if (!error) return Effect.void
          closed = true
          outgoing.close(new Transport.Failure({ reason: error.reason, direction: "inbound" }))
          incoming.close(error)
          return Effect.fail(error)
        })
      }
    }
    return {
      client: endpoint(up, down), server: endpoint(down, up),
      get tick() { return tick },
      get closed() { return closed },
      get partitioned() { return partitioned },
      get upstream() { return up.stats() },
      get downstream() { return down.stats() },
      advance(ticks = 1) {
        if (!Number.isSafeInteger(ticks) || ticks < 0 || !Number.isSafeInteger(tick + ticks)) {
          throw new RangeError("Invalid network tick count")
        }
        tick += ticks
        return up.deliver(tick) + down.deliver(tick)
      },
      partition(active) {
        partitioned = active
        if (active) {
          up.discard()
          down.discard()
        }
      },
      shape
    }
  })
}
