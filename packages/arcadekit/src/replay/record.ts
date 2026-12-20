import { replay as replayFormat } from "../internal/formats.js"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { EncodedTree } from "../internal/checkpoint.js"
import { freeze } from "../internal/data.js"
import { Trace, type Commit, type Source } from "../internal/trace.js"
import { boundary, evidence } from "./evidence.js"
import { RecordingError, type Recording, type Tick } from "./format.js"
import * as Snapshot from "./Snapshot.js"

export interface Options {
  /** Optional compatibility key for the game's rules and content. */
  readonly build?: string
  /** Maximum retained ticks. Old history expires in whole checkpoint intervals. */
  readonly maxTicks?: number
  readonly checkpointInterval?: number
  /** Keep full ECS data per tick for field-level diagnostics, or only its fingerprint. */
  readonly worlds?: Recording["worlds"]
}

export interface Recorder {
  readonly snapshot: Effect.Effect<Recording, RecordingError>
  readonly stop: Effect.Effect<Recording, RecordingError>
}

/** Shared by eager recording and on-demand exports from an inspector's history. */
export function encodeTick(
  commit: Commit, checkpoint: string, match: boolean, worlds: Recording["worlds"], includeCheckpoint: boolean
): Tick {
  // Reuse the encoded world for retained instances. Only a retired source needs a separate checkpoint.
  const tree: EncodedTree | undefined = match ? JSON.parse(checkpoint) : undefined
  const states = tree && new Map(tree.nodes.map(m => [m.id, m.checkpoint] as const))
  const frames = commit.frames.map(({ slot, frame }) => evidence(slot, frame, worlds, states ? states.get(slot.id) : checkpoint))
  return freeze({
    tick: commit.tick, frames, hash: Snapshot.hash(checkpoint),
    ...(tree && { boundary: boundary(commit, tree) }),
    ...(includeCheckpoint && { checkpoint })
  })
}

function start(source: Source, options: Options) {
  const { build, worlds = "hash", maxTicks = 3600, checkpointInterval = Math.min(60, maxTicks) } = options
  if (!Number.isSafeInteger(checkpointInterval) || !Number.isSafeInteger(maxTicks) ||
      checkpointInterval < 1 || checkpointInterval > maxTicks) {
    throw new RangeError("Expected 1 <= checkpointInterval <= maxTicks")
  }
  const live = source[Trace]
  const checkpoint = live.checkpoint()
  const data = JSON.parse(checkpoint)
  const match = "nodes" in data
  const pending = live.pending()
  let initial: Recording["initial"] = {
    tick: data.tick, checkpoint, hash: Snapshot.hash(checkpoint), ...(pending !== undefined && { pending })
  }
  const ticks: Tick[] = []
  let failure: RecordingError | undefined

  function capture(commit: Commit) {
    try {
      ticks.push(encodeTick(commit, live.checkpoint(), match, worlds, (commit.tick - initial.tick) % checkpointInterval === 0))
      if (ticks.length > maxTicks) {
        const anchor = ticks[checkpointInterval - 1]!
        initial = {
          tick: anchor.tick, hash: anchor.hash, checkpoint: anchor.checkpoint!,
          ...(anchor.boundary?.pending && { pending: anchor.boundary.pending })
        }
        ticks.splice(0, checkpointInterval)
      }
    } catch (cause) {
      // Invalid debug data must never turn a committed gameplay tick into a failed one.
      failure = new RecordingError({ tick: commit.tick, cause })
      detach()
    }
  }

  const detach = live.subscribe(capture)
  const snapshot = Effect.suspend<Recording, RecordingError, never>(() => failure ? Effect.fail(failure) : Effect.succeed(freeze({
    format: replayFormat, random: "lcg32/1", worlds, ...(build === undefined ? {} : { build }),
    initial, ticks: ticks.slice(), endTick: ticks.at(-1)?.tick ?? initial.tick
  })))
  return { detach, snapshot, stop: Effect.andThen(Effect.sync(detach), snapshot) }
}

/** Attach to a headless or browser handle at its current committed tick. */
export function record(source: Source, options: Options = {}): Effect.Effect<Recorder, RecordingError, Scope.Scope> {
  return Effect.acquireRelease(
    Effect.try({ try: () => start(source, options), catch: cause => new RecordingError({ cause }) }),
    recorder => Effect.sync(recorder.detach)
  )
}
