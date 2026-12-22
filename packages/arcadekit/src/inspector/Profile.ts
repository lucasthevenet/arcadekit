/**
 * Measure a running kernel game: what each tick cost, which ECS systems spent it, how much memory the worlds hold
 * and what crossed the network.
 *
 * It watches through the kernel's own probe, so a game nobody profiles pays nothing. Phase 6 of
 * `design/rendering-api/PLAN.md` renames this module to `Profiler`, once the old runtime's profiler is gone.
 */
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Connection } from "../transport/Transport.js"
import type { Source } from "./source.js"
import { track } from "./tracking.js"
import { counters, measuring } from "./traffic.js"

export type { Source }

export interface Options {
  /** How many ticks and display frames to keep. Defaults to 300. */
  readonly maxTicks?: number
  /** Monotonic clock in milliseconds. Defaults to performance.now(). */
  readonly now?: () => number
  /** Bytes used by the JS heap. Defaults to performance.memory where it exists. */
  readonly heapUsed?: () => number | undefined
  /** Traffic totals, usually `traffic().read`. A session's own prediction counters are added to them. */
  readonly network?: () => Network
  /** Simulation steps per second, for the budget. A host says its own rate; a bare session defaults to 60. */
  readonly hz?: number
}

export interface System {
  readonly name: string
  readonly phase: string
  /** Relative to the first measurement of this node in this tick. */
  readonly offsetMs: number
  readonly ms: number
}

/** The ECS systems of one node, as they ran in one tick. A node without a world takes no samples. */
export interface Node {
  /** The session the node belongs to, by the path of the node that selected it. The local tree is the empty path. */
  readonly at: string
  /** The node's path inside its session. */
  readonly path: string
  readonly scene: string
  /** From the first system of this node to the last. */
  readonly ms: number
  readonly systems: readonly System[]
}

export interface Memory {
  readonly entities: number
  readonly slots: number
  /** Typed ECS columns and presence maps, including spare capacity. */
  readonly columnBytes: number
  /** Serialized solver snapshots in the committed worlds. */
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
  /** How far the prediction of the furthest session ran ahead of its confirmed tick. */
  readonly lead?: number
  readonly rollbacks?: number
}

export interface Tick {
  readonly tick: number
  /** The whole tick, when a host measured it. A session a test steps reports its measured ECS work instead. */
  readonly ms: number | null
  readonly nodes: readonly Node[]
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
  readonly format: 2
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
  /** Current counters, including traffic since the most recent tick. */
  readonly network: Network | undefined
}

export interface Handle {
  readonly snapshot: Effect.Effect<Report>
  readonly clear: Effect.Effect<void>
  readonly stop: Effect.Effect<void>
}

export class Unavailable extends Data.TaggedError("ProfileUnavailable")<{ readonly cause: unknown }> {}

/**
 * Watch one session or one mounted host until the scope closes. No DOM and no replay encoding is needed.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Scene, Session } from "arcadekit"
 * import { Profile } from "arcadekit/inspector"
 *
 * const Counter = Scene.simulation({ name: "Counter", model: Schema.Struct({ ticks: Schema.Int }) })
 * const CounterLogic = Counter.logic({ init: () => ({ ticks: 0 }), step: $ => $.evolve({ ticks: n => n + 1 }) })
 *
 * export const report = Effect.scoped(Effect.gen(function*() {
 *   const session = Session.run(Session.local(CounterLogic))
 *   const profile = yield* Profile.attach(session, { maxTicks: 120 })
 *   yield* session.tick()
 *   return yield* profile.snapshot
 * }))
 * ```
 *
 * @category Profiling
 * @since 1.0.0-alpha.3
 */
export function attach(source: Source, options: Options = {}): Effect.Effect<Handle, Unavailable, Scope.Scope> {
  return Effect.acquireRelease(
    Effect.try({
      try: () => {
        const log = track(source, options)
        return { snapshot: Effect.sync(log.report), clear: Effect.sync(log.clear), stop: Effect.sync(log.close) }
      },
      catch: cause => new Unavailable({ cause })
    }),
    handle => handle.stop
  )
}

/** What `traffic` counts. Every one of them is known from the start. */
export type Totals = Required<Pick<Network,
  "sentBytes" | "receivedBytes" | "sentPackets" | "receivedPackets" | "backpressure">>

/**
 * Count the accepted UTF-8 packets of one or more links without retaining their contents.
 *
 * @category Profiling
 * @since 1.0.0-alpha.3
 */
export function traffic(): {
  readonly wrap: (connection: Connection) => Connection
  readonly packet: (direction: "sent" | "received", packet: string) => void
  readonly read: () => Totals
  readonly reset: () => void
} {
  const tally = counters()
  return { wrap: measuring(tally), packet: tally.packet, read: tally.read, reset: tally.reset }
}
