import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as Session from "../Session.js"
import * as Scene from "../Scene.js"
import { Diverged, InvalidReplay, type Recording, type Tick } from "./format.js"
import { Offline, Fixtures } from "../internal/commands.js"
import { play, type Compatibility, type Error, type Program } from "./playback.js"
import * as Snapshot from "./Snapshot.js"
import * as Values from "./values.js"

export { record, type Options, type Recorder } from "./record.js"
/**
 * Kernel sessions, replay format 9. The names end in `Session` only while format 8 is still here; phase 6 of
 * `design/rendering-api/PLAN.md` deletes format 8 and folds these into `encode`, `decode` and `Recording`.
 */
export {
  decode as decodeSession, encode as encodeSession, fingerprint, run,
  type Position as SessionPosition, type Recording as SessionRecording, type RunOptions
} from "./session.js"
export type { Compatibility, Error, Program }
export {
  decode, encode, Diverged, InvalidReplay, RecordingError, SimulationFailed,
  type Boundary, type Frame, type Recording, type Tick
} from "./format.js"

export type Position<G extends Program> = {
  readonly tick: number
  readonly checkpoint: string
  readonly hash: string
} & (G extends Scene.WithChildren ? {
  readonly state: Scene.State<G["spec"]> & Pick<Session.Snapshot<Scene.Members<G>>, "tick" | "scenes" | "current" | "pending">
  readonly frames: Session.MatchFrame<Scene.Members<G>, never>["frames"]
} : {
  readonly state: Scene.State<G["spec"]>
  readonly frame: Scene.Frame<G["spec"]> | undefined
})

export type Branch<G extends Program> = Session.Handle<G, never, never>

type Prepared<G> = G extends Scene.WithChildren
  ? Extract<Scene.Members<G>, { readonly spec: { readonly prepared: NonNullable<Scene.Spec["prepared"]> } }>
  : never
export type BranchOptions<G extends Program> = Compatibility & {
  /** Pure fixtures for new scene entries on the alternate timeline. */
  readonly prepare?: [Prepared<G>] extends [never] ? never : {
    readonly [S in Prepared<G> as S["spec"]["name"]]?: (props: Scene.Props<S["spec"]>) => Scene.Prepared<S["spec"]>
  }
}

/** Re-execute every tick, including those before intermediate checkpoints. */
export function verify<G extends Program>(
  game: G, recording: Recording, options: Compatibility = {}
): Effect.Effect<Position<G>, Error> {
  return play(game, recording, recording.endTick, false, options)
}

/** Inspect an absolute tick from the closest preceding checkpoint. */
export function seek<G extends Program>(
  game: G, recording: Recording, tick: number, options: Compatibility = {}
): Effect.Effect<Position<G>, Error> {
  return play(game, recording, tick, true, options)
}

/** Open an independent headless timeline with no policies, resource hooks or live data loaders. */
export function branch<G extends Program>(
  game: G, recording: Recording, tick: number, options: BranchOptions<NoInfer<G>> = {}
): Effect.Effect<Branch<G>, Error, Scope.Scope> {
  return Effect.gen(function*() {
    const point = yield* seek(game, recording, tick, options)
    const invalid = (cause: unknown) => new InvalidReplay({ tick, cause })
    // Restore reads the recorded state. Resolve pure fixtures lazily on new
    // child entries, including children which were absent at the branch point.
    const fixtures: Readonly<Record<string, ((props: never) => unknown) | undefined>> = options.prepare ?? {}
    const offline = game as unknown as Scene.Scene<Scene.Spec>
    return (yield* Session.restore(offline, point.checkpoint).pipe(
      Effect.provideService(Offline, true),
      Effect.provideService(Fixtures, fixtures),
      Effect.mapError(invalid)
    )) as Branch<G>
  })
}

function comparable(tape: Recording, tick: Tick, compact: boolean) {
  if (!compact || tape.worlds === "hash") return tick.frames
  return tick.frames.map(frame => frame.state.world === undefined ? frame : {
    ...frame, state: { ...frame.state, world: Values.hash(frame.state.world) }
  })
}

/** Compare two runs in tick order. Periodic checkpoints do not affect equality. */
export function diff(expected: Recording, actual: Recording): Diverged | undefined {
  const start = expected.initial.tick
  const first = Snapshot.diff(expected.initial.checkpoint, actual.initial.checkpoint)
  if (first) return new Diverged({ tick: start, ...first })
  if (expected.initial.pending !== actual.initial.pending) {
    return new Diverged({ tick: start, path: ["pending"], expected: expected.initial.pending, actual: actual.initial.pending })
  }
  const count = Math.max(expected.ticks.length, actual.ticks.length)
  for (let i = 0; i < count; i++) {
    const a = expected.ticks[i]
    const b = actual.ticks[i]
    const tick = start + i + 1
    if (!a || !b) return new Diverged({ tick, path: ["tick"], expected: a?.tick, actual: b?.tick })
    const compact = expected.worlds !== actual.worlds
    const difference = Values.diff(comparable(expected, a, compact), comparable(actual, b, compact))
    if (difference) {
      const index = difference.path[0]
      const scene = typeof index === "number" ? a.frames[index]?.name ?? b.frames[index]?.name : undefined
      return new Diverged({ tick, ...difference, ...(scene && { scene }), path: ["frames", ...difference.path] })
    }
    const boundary = Values.diff(a.boundary, b.boundary)
    if (boundary) return new Diverged({ tick, ...boundary, path: ["boundary", ...boundary.path] })
    if (a.hash !== b.hash) return new Diverged({ tick, path: ["hash"], expected: a.hash, actual: b.hash })
  }
  return undefined
}
