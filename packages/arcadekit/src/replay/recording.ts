/**
 * What a session needs to run again, and nothing else.
 *
 * A recording holds the seed, the root props, the roster changes and one frame per member per tick, taken after the
 * local pass. Playback is a plain loop over the kernel's tick, so there is no second copy of it. A simulation starts no
 * effects, so playback needs only the solver of its physics. A policy result travels as a `Message.authority` inside the
 * authority's frame, so it is replayed like any other input and the policy never runs again.
 */
import type * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { Frame as FrameCodec } from "../input/frame.js"
import { compiledOf, decodeProps, type Game, type ServicesOf, type Shape } from "../internal/kernel/game.js"
import { load, save } from "../internal/kernel/checkpoint.js"
import { program, type Program } from "../internal/kernel/program.js"
import type { Fact, Input, State } from "../internal/kernel/records.js"
import type { Confirmed } from "../internal/kernel/timeline.js"
import { replay as replayFormat } from "../internal/formats.js"
import { freeze } from "../internal/data.js"
import * as Snapshot from "./Snapshot.js"
import * as Values from "./values.js"

export class InvalidReplay extends Data.TaggedError("InvalidReplay")<{
  readonly tick?: number
  readonly cause: unknown
}> {}

export class Diverged extends Data.TaggedError("Diverged")<Snapshot.Difference & {
  readonly tick: number
  /** The node in which the two differ. */
  readonly node?: string
}> {
  override get message() {
    return `Replay diverged at tick ${this.tick}${this.node ? " in " + this.node : ""} at ${this.path.join(".")}`
  }
}

export class SimulationFailed extends Data.TaggedError("SimulationFailed")<{
  readonly tick: number
  readonly game: string
  readonly cause: unknown
}> {}

const strict = { onExcessProperty: "error" } as const
const counter = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER - 1 }))
const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{16}$/))
const text = Schema.String.check(Schema.isNonEmpty())

/** A roster change. A member holds one slot, so a list that names somebody twice is damaged. */
const change = Schema.Struct({ at: counter, members: Schema.Array(Schema.String).check(Schema.isUnique()) })
const entry = Schema.Struct({
  frames: Schema.Record(Schema.String, FrameCodec),
  /** The fingerprint of this tick's checkpoint, on the ticks the recorder fingerprints. */
  hash: Schema.optionalKey(digest),
  /** A checkpoint, so a replay can start here instead of at the beginning. */
  checkpoint: Schema.optionalKey(Schema.String)
})

const format = Schema.Struct({
  format: Schema.Literal(replayFormat),
  /** The name of the game that can run it. */
  game: text,
  seed: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff })),
  /** The root's props, encoded with their schema. */
  props: Schema.Json,
  /** The tick the first recorded frame advances from. */
  start: counter,
  /** The checkpoint of `start`. */
  checkpoint: Schema.String,
  /** Whose frames may carry a `Message.authority`. It need not be a member. */
  authority: Schema.optionalKey(Schema.String),
  /** Roster changes in tick order. The first one is the roster of the first recorded tick. */
  roster: Schema.NonEmptyArray(change),
  ticks: Schema.Array(entry)
})

export type Recording = typeof format.Type

/**
 * The fingerprint of a commit, read from its checkpoint.
 *
 * @category Replay
 * @since 1.0.0-alpha.3
 */
export const fingerprint = (program: Program, state: State): string =>
  Values.hash(JSON.parse(save(program, state)) as Values.Json)

export interface RecorderOptions {
  /** The root's props as JSON. Asked for with each snapshot, so props that have no JSON form stop no session. */
  readonly props?: () => Schema.Json
  readonly authority?: string
  /** Fingerprint and anchor every nth tick. Zero records neither. */
  readonly checkpointInterval?: number
}

export interface Recorder {
  /** Add one confirmed tick. Ticks must arrive in order, starting at the tick after the recorder's start. */
  readonly add: (confirmed: Pick<Confirmed, "tick" | "state" | "input">) => void
  readonly snapshot: () => Recording
}

/**
 * Record a session from a committed state. The session adds each confirmed tick as the timeline settles it.
 *
 * @category Replay
 * @since 1.0.0-alpha.3
 */
export function recorder(program: Program, start: State, options: RecorderOptions = {}): Recorder {
  const { props = () => ({}), authority, checkpointInterval = 60 } = options
  if (!Number.isSafeInteger(checkpointInterval) || checkpointInterval < 0) {
    throw new RangeError("Expected a nonnegative checkpoint interval")
  }
  const anchor = save(program, start)
  const roster: { readonly at: number; readonly members: readonly string[] }[] = []
  const ticks: (typeof entry.Type)[] = []
  let last: readonly string[] | undefined
  return {
    add({ tick, state, input }) {
      if (tick !== start.tick + ticks.length + 1) throw new RangeError(`Expected tick ${start.tick + ticks.length + 1}`)
      if (last === undefined || last.join() !== input.roster.join()) {
        roster.push({ at: tick, members: [...input.roster] })
        last = input.roster
      }
      const marked = checkpointInterval > 0 && (tick - start.tick) % checkpointInterval === 0
      ticks.push({
        frames: input.frames,
        ...(marked && { hash: fingerprint(program, state), checkpoint: save(program, state) })
      })
    },
    snapshot(): Recording {
      const changes: Recording["roster"] = roster.length > 0
        ? [roster[0]!, ...roster.slice(1)]
        : [{ at: start.tick + 1, members: [...start.roster] }]
      return freeze({
        format: replayFormat, game: program.name, seed: start.seed, props: props(),
        start: start.tick, checkpoint: anchor,
        ...(authority !== undefined && { authority }),
        roster: changes,
        ticks: ticks.slice()
      })
    }
  }
}

/**
 * Write a recording.
 *
 * @category Replay
 * @since 1.0.0-alpha.3
 */
export const encode = (recording: Recording): string => JSON.stringify(recording)

const parse = Schema.decodeUnknownSync(format, strict)

/**
 * Read a recording. A recording whose ticks, rosters or anchors do not line up is rejected.
 *
 * @category Replay
 * @since 1.0.0-alpha.3
 */
export function decode(json: string): Effect.Effect<Recording, InvalidReplay> {
  return Effect.try({
    try() {
      const tape = parse(JSON.parse(json))
      const first = tape.roster[0]
      if (first.at !== tape.start + 1) throw new TypeError("The first roster change must open the recording")
      tape.roster.reduce((previous, next) => {
        if (next.at <= previous) throw new TypeError("Roster changes must be in tick order")
        return next.at
      }, tape.start)
      if (tape.roster.at(-1)!.at > tape.start + tape.ticks.length) throw new TypeError("A roster change has no tick")
      for (const [index, item] of tape.ticks.entries()) {
        const tick = tape.start + index + 1
        if (item.checkpoint !== undefined && (JSON.parse(item.checkpoint) as State).tick !== tick) {
          throw new TypeError(`Damaged checkpoint at tick ${tick}`)
        }
      }
      if ((JSON.parse(tape.checkpoint) as State).tick !== tape.start) {
        throw new TypeError(`Damaged checkpoint at tick ${tape.start}`)
      }
      return freeze(tape)
    },
    catch: cause => new InvalidReplay({ cause })
  })
}

/** The roster of one tick: the newest change at or before it. */
const rosterAt = (recording: Recording, tick: number): readonly string[] =>
  recording.roster.findLast(item => item.at <= tick)?.members ?? recording.roster[0].members

/** What entered one tick, rebuilt from the recording. Frames are already post-routing, so nothing is routed again. */
const inputAt = (recording: Recording, tick: number): Input => ({
  roster: rosterAt(recording, tick),
  frames: recording.ticks[tick - recording.start - 1]!.frames,
  ...(recording.authority !== undefined && { authority: recording.authority })
})

/** Why this game cannot replay the recording, when another one made it. */
const foreign = (name: string, { game }: Recording) =>
  name === game ? undefined : new InvalidReplay({ cause: new TypeError(`Expected ${game}, found ${name}`) })

export interface Position<S extends Shape = Shape> {
  readonly tick: number
  readonly state: State<S["root"], S["model"]>
  /** Ask the root of the game something, as of this tick. */
  readonly read: <A>(what: (root: S["root"]) => A | Effect.Effect<A, never, any>) => A
  readonly checkpoint: string
  readonly hash: string
  /** What the game announced in the last replayed tick. */
  readonly facts: readonly Fact[]
  /** Ticks whose recorded fingerprint did not match the replay. Empty when the replay is faithful. */
  readonly diverged: readonly number[]
}

export interface RunOptions {
  /** Stop at this tick. Defaults to the end of the recording. */
  readonly at?: number
  /** Start at the newest anchor at or before `at` instead of replaying everything before it. */
  readonly seek?: boolean
}

/**
 * Replay a recording over the kernel's tick. The logic and the recording are all it needs.
 *
 * @category Replay
 * @since 1.0.0-alpha.3
 */
export function over(
  program: Program, recording: Recording, options: RunOptions = {}
): Effect.Effect<Position, InvalidReplay | SimulationFailed> {
  return Effect.suspend<Position, InvalidReplay | SimulationFailed, never>(() => {
    const end = recording.start + recording.ticks.length
    const { at = end, seek = false } = options
    const other = foreign(program.name, recording)
    if (other !== undefined) return Effect.fail(other)
    if (!Number.isSafeInteger(at) || at < recording.start || at > end) {
      return Effect.fail(new InvalidReplay({ cause: new RangeError(`No tick ${at} in the recording`) }))
    }
    let from = recording.start
    let anchor = recording.checkpoint
    if (seek) {
      for (let tick = at; tick > recording.start; tick--) {
        const saved = recording.ticks[tick - recording.start - 1]!.checkpoint
        if (saved !== undefined) {
          from = tick
          anchor = saved
          break
        }
      }
    }
    let state: State
    try {
      state = load(program, anchor)
    } catch (cause) {
      return Effect.fail(new InvalidReplay({ tick: from, cause }))
    }
    const diverged: number[] = []
    let facts: readonly Fact[] = []
    for (let tick = from + 1; tick <= at; tick++) {
      const collected: Fact[] = []
      try {
        state = program.tick(state, inputAt(recording, tick), { emitted: fact => collected.push(fact) })
      } catch (cause) {
        return Effect.fail(new SimulationFailed({ tick, game: recording.game, cause }))
      }
      facts = collected
      const expected = recording.ticks[tick - recording.start - 1]!.hash
      if (expected !== undefined && expected !== fingerprint(program, state)) diverged.push(tick)
    }
    return Effect.succeed(Object.freeze({
      read: (what: (root: never) => unknown) => state.game.read(what as never), tick: at, state, checkpoint: save(program, state), hash: fingerprint(program, state),
      facts: Object.freeze(facts), diverged: Object.freeze(diverged)
    }) as unknown as Position)
  })
}

/**
 * Replay a recording from the logic alone. A simulation starts no effects, so only the solver of its physics is left
 * to provide.
 *
 * @category Replay
 * @since 1.0.0-alpha.3
 */
export function run<S extends Shape, R>(
  game: Game<S, R>, recording: Recording, options: RunOptions = {}
): Effect.Effect<Position<S>, InvalidReplay | SimulationFailed, ServicesOf<Game<S, R>>> {
  return Effect.contextWith((services: Context.Context<never>) => {
    // The props are read with the schema of this game, so a recording of another one is told apart first.
    const other = foreign(game.name, recording)
    if (other !== undefined) return Effect.fail(other)
    let props: unknown
    try {
      props = decodeProps(compiledOf(game), recording.props)
    } catch (cause) {
      return Effect.fail(new InvalidReplay({ cause }))
    }
    return over(program(game, { services, props }), recording, options)
  }) as never
}

/** One node of a checkpoint, as text holds it. */
interface Written {
  readonly name: string
  readonly id: number
  readonly children?: readonly Written[]
}

/** Where two commits differ first, with the path of the node that holds it. */
function parted(tick: number, expected: string, actual: string): Diverged | undefined {
  const found = Snapshot.diff(expected, actual)
  if (!found) return undefined
  const names: string[] = []
  const [, part, ...rest] = found.path
  let at = part === "root" ? (JSON.parse(expected) as { readonly tree: { readonly root: Written } }).tree.root : undefined
  if (at) names.push(at.name)
  for (let i = 0; at && rest[i] === "children" && typeof rest[i + 1] === "number"; i += 2) {
    at = at.children?.[rest[i + 1] as number]
    if (at) names.push(at.name === "#" ? String(at.id) : at.name)
  }
  return new Diverged({ tick, ...found, ...(names.length > 0 && { node: names.join("/") }) })
}

/**
 * Replay a whole recording and hold it to every anchor it carries. Fails with `Diverged` at the first anchor the logic
 * no longer reaches, which names the scene and the field. Record with `checkpointInterval: 1` to learn the exact tick.
 *
 * @category Replay
 * @since 1.0.0-alpha.3
 */
export function verify<S extends Shape, R>(
  game: Game<S, R>, recording: Recording
): Effect.Effect<Position<S>, InvalidReplay | SimulationFailed | Diverged, ServicesOf<Game<S, R>>> {
  return Effect.gen(function*() {
    const end = yield* run(game, recording)
    const at = end.diverged[0]
    if (at === undefined) return end
    const { hash, checkpoint } = recording.ticks[at - recording.start - 1]!
    const there = yield* run(game, recording, { at })
    return yield* Effect.fail(
      (checkpoint === undefined ? undefined : parted(at, checkpoint, there.checkpoint)) ??
        new Diverged({ tick: at, path: ["hash"], expected: hash, actual: there.hash }))
  })
}

/**
 * Compare two recordings in tick order: where they start, then who was in the match and what each player did. Anchors
 * both carry are compared too, so two runs of changed logic under the same input also part.
 *
 * @category Replay
 * @since 1.0.0-alpha.3
 */
export function diff(expected: Recording, actual: Recording): Diverged | undefined {
  const { start } = expected
  const began = parted(start, expected.checkpoint, actual.checkpoint)
  if (began) return began
  const count = Math.max(expected.ticks.length, actual.ticks.length)
  for (let i = 0; i < count; i++) {
    const tick = start + i + 1, a = expected.ticks[i], b = actual.ticks[i]
    if (!a || !b) return new Diverged({ tick, path: ["tick"], expected: a && tick, actual: b && tick })
    const entered = (tape: Recording, frames: unknown) =>
      JSON.parse(JSON.stringify({ roster: rosterAt(tape, tick), frames })) as Values.Json
    const input = Values.diff(entered(expected, a.frames), entered(actual, b.frames))
    if (input) return new Diverged({ tick, ...input })
    if (a.checkpoint === undefined || b.checkpoint === undefined) continue
    const state = parted(tick, a.checkpoint, b.checkpoint)
    if (state) return state
  }
  return undefined
}
