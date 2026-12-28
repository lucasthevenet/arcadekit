/**
 * Measure a running game: what each tick cost, which nodes and ECS systems spent it, how much memory the game holds
 * and what crossed the network.
 *
 * It watches through the probe of a session, so a game nobody profiles pays nothing.
 */
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Transport } from "arcadekit/transport"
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

/**
 * What all nodes of one class took in one tick, or one server such as `Physics2D`, or one system of an ECS world. The
 * systems of a world run inside its node, so what `World` took holds what they took.
 */
export interface Timing {
  /** The class of the nodes, or the name of the server or the system. */
  readonly name: string
  /** `process` for nodes, `after` for a server, and the phase it runs in for a system. */
  readonly phase: string
  readonly ms: number
  /** How many of them ran. On a page this counts what a rollback ran again too. */
  readonly count: number
}

/** What one part of the game took in one tick: the page itself, or a session a node of it holds. */
export interface Part {
  /** The path of the node that holds the session. The page and a bare session are at the empty path. */
  readonly at: string
  /** From the first measurement to the last. */
  readonly ms: number
  /** In the order in which each was first done. */
  readonly timings: readonly Timing[]
}

export interface Memory {
  readonly nodes: number
  /** What the ECS worlds of all nodes hold together. */
  readonly entities: number
  readonly slots: number
  /** Typed ECS columns and presence maps, including spare capacity. */
  readonly columnBytes: number
  /** Serialized solver snapshots in the commits. */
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
  /** The whole tick, when a host measured it. A session a test steps reports what its nodes took instead. */
  readonly ms: number | null
  /** What the nodes of each part took. A part in which nothing ran is left out. */
  readonly nodes: readonly Part[]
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
  readonly format: 3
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

/** An option has a value that cannot be. */
export class Unavailable extends Data.TaggedError("ProfilerUnavailable")<{ readonly cause: unknown }> {}

/**
 * Watch one session or one mounted page until the scope closes, beside any other tool that does. No DOM and no replay
 * encoding is needed.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Session } from "arcadekit"
 * import { Profiler } from "@arcadekit/devtools"
 *
 * class Counter extends Node.Service<Counter>()("Counter", {
 *   make: Effect.gen(function*() {
 *     const ticks = yield* Node.state(0)
 *     yield* Node.process(ticks.update(n => n + 1))
 *     return { ticks: ticks.get }
 *   })
 * }) {}
 *
 * export const report = Effect.scoped(Effect.gen(function*() {
 *   const session = yield* Session.run(Node.simulation(Counter))
 *   const profile = yield* Profiler.attach(session, { maxTicks: 120 })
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
  readonly wrap: (connection: Transport.Connection) => Transport.Connection
  readonly packet: (direction: "sent" | "received", packet: string) => void
  readonly read: () => Totals
  readonly reset: () => void
} {
  const tally = counters()
  return { wrap: measuring(tally), packet: tally.packet, read: tally.read, reset: tally.reset }
}
