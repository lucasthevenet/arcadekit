import { Composition } from "../Composition.js"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as Simulation from "../Simulation.js"
import * as Session from "../Session.js"
import type * as Scene from "../Scene.js"
import { Diverged, InvalidReplay, type Recording, type Tick } from "./format.js"
import { Offline } from "../internal/commands.js"
import { play, type Compatibility, type Error, type Program } from "./playback.js"
import * as Snapshot from "./Snapshot.js"
import * as Values from "./values.js"

export { record, type Options, type Recorder } from "./record.js"
export type { Compatibility, Error, Program }
export {
  decode, encode, Diverged, InvalidReplay, RecordingError, SimulationFailed,
  type Boundary, type Frame, type Move, type Recording, type Tick
} from "./format.js"

type Scenes<G> = G extends { readonly definition: { readonly scenes: readonly (infer S extends Scene.Any)[] } } ? S : never

export type Position<G extends Program> = {
  readonly tick: number
  readonly checkpoint: string
  readonly hash: string
} & (G extends { readonly scene: infer S extends Scene.Any } ? {
  readonly state: Scene.State<S["spec"]>
  readonly frame: Scene.Frame<S["spec"]> | undefined
} : {
  readonly state: Pick<Session.Snapshot<Scenes<G>>, "tick" | "scenes" | "current" | "pending">
  readonly frames: Session.MatchFrame<Scenes<G>, never>["frames"]
})

export type Branch<G extends Program> = G extends { readonly scene: infer S extends Scene.Any }
  ? Session.Session<S["spec"]> : Session.Match<Scenes<G>>

type Prepared<G> = Extract<Scenes<G>, { readonly spec: { readonly prepared: NonNullable<Scene.Spec["prepared"]> } }>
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
    if ("scene" in game) {
      const offline = Simulation.fromScene(game.scene as Scene.Scene<Scene.Spec>)
      return (yield* Session.restore(offline, point.checkpoint).pipe(Effect.provideService(Offline, true), Effect.mapError(invalid))) as Branch<G>
    }
    const fixtures: Readonly<Record<string, ((props: never) => unknown) | undefined>> = options.prepare ?? {}
    const hooks: Scene.Preparation<Scene.Any, never, never>[] = []
    for (const [name, prepare] of Object.entries(fixtures)) {
      // A conditional scene may first become active on this alternate timeline.
      // Use only the target of its data hook. Never call a live loader here.
      const scene = game.definition.scenes.find(s => s.spec.name === name)
        ?? (game instanceof Composition
          ? game.preparations.find(hook => hook.phase === "data" && hook.scene.spec.name === name)?.scene
          : undefined)
      if (!scene?.spec.prepared || !prepare) return yield* Effect.fail(invalid(new TypeError(`Unexpected fixture for ${name}`)))
      hooks.push({ scene, phase: "data", run: ({ props }) => Effect.sync(() => prepare(props)) })
    }
    const offline = new Composition(game.definition, [], hooks)
    return (yield* Session.restore(offline, point.checkpoint).pipe(Effect.provideService(Offline, true), Effect.mapError(invalid))) as Branch<G>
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
