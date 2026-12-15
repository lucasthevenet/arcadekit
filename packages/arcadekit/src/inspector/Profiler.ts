import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Source } from "../internal/trace.js"
import type { Connection, Failure } from "../transport/Transport.js"
import { recorder } from "./recorder.js"
import { counters } from "./traffic.js"

export interface Options {
  /** Independent limits for simulation ticks and display frames. Defaults to 300. */
  readonly maxTicks?: number
  /** Monotonic clock in milliseconds. Defaults to performance.now(). */
  readonly now?: () => number
  /** Bytes used by the JS heap. Defaults to performance.memory when available. */
  readonly heapUsed?: () => number | undefined
  /** Transport totals or a sample from a custom network stack. Overrides matching automatic counters. */
  readonly network?: () => Network
}

export interface System {
  readonly name: string
  readonly phase: string
  /** Relative to the start of this scene's step. */
  readonly offsetMs: number
  readonly ms: number
}

export interface Step {
  readonly scene: string
  readonly instance: number
  readonly ms: number
  readonly systems: readonly System[]
}

export interface Memory {
  readonly entities: number
  readonly slots: number
  /** Typed ECS columns and presence maps, including spare capacity. */
  readonly columnBytes: number
  /** Serialized solver snapshots in the selected world states. */
  readonly physicsBytes: number
  readonly bodies: number
  readonly contacts: number
  readonly heapUsed?: number
}

export interface Network {
  readonly sentBytes?: number
  readonly receivedBytes?: number
  readonly sentPackets?: number
  readonly receivedPackets?: number
  readonly backpressure?: number
  readonly connections?: number
  readonly queued?: number
  readonly lostPackets?: number
  readonly rttMs?: number
  readonly lead?: number
  readonly rollbacks?: number
}

export interface Tick {
  readonly tick: number
  /** Sum of scene steps. Null if prediction happened before attachment. */
  readonly ms: number | null
  readonly scenes: readonly Step[]
  readonly memory: Memory
  readonly network: Network | undefined
}

export interface Frame {
  readonly tick: number
  readonly intervalMs: number | null
  readonly drawMs: number
  readonly steps: number
  readonly dropped: number
  readonly backlog: number
}

export interface Report {
  readonly format: 1
  readonly ticks: readonly Tick[]
  readonly frames: readonly Frame[]
  readonly summary: {
    readonly budgetMs: number
    readonly meanMs: number
    readonly p95Ms: number
    readonly peakMs: number
    readonly overBudget: number
    readonly dropped: number
    readonly sampleErrors: number
  }
  /** Current counters, including traffic since the most recent commit. */
  readonly network: Network | undefined
}

export interface Handle {
  readonly snapshot: Effect.Effect<Report>
  readonly clear: Effect.Effect<void>
  readonly stop: Effect.Effect<void>
}

export class Unavailable extends Data.TaggedError("ProfilerUnavailable")<{ readonly cause: unknown }> {}

/** Observe one running session until scope exit. No DOM or replay encoding is required. */
export function attach(source: Source, options: Options = {}): Effect.Effect<Handle, Unavailable, Scope.Scope> {
  return Effect.acquireRelease(
    Effect.try({
      try: () => {
        const log = recorder(source, options)
        return { snapshot: Effect.sync(log.report), clear: Effect.sync(log.clear), stop: Effect.sync(log.close) }
      },
      catch: cause => new Unavailable({ cause })
    }),
    handle => handle.stop
  )
}

/** Measure accepted UTF-8 packets on one or more links without retaining their contents. */
export function traffic() {
  const tally = counters()
  function wrap(connection: Connection): Connection {
    const observe = <A>(effect: Effect.Effect<A, Failure>) =>
      Effect.tapError(effect, error => Effect.sync(() => {
        if (error.reason === "backpressure") tally.pressure()
      }))
    return {
      receive: Effect.tap(observe(connection.receive), packet => Effect.sync(() => tally.packet("received", packet))),
      send: packet => Effect.tap(observe(connection.send(packet)), () => Effect.sync(() => tally.packet("sent", packet))),
      close: connection.close
    }
  }
  return { wrap, packet: tally.packet, read: tally.read, reset: tally.reset }
}
