/**
 * What a session needs to run again, and nothing else.
 *
 * A recording holds the seed, the root props, who came and went, and for each tick one frame per member and what the
 * authority said, taken after the local pass. Playback is a plain loop over the kernel's tick, so there is no second copy
 * of it. A simulation starts no effects, so playback needs only the solver of its physics. A policy result is a
 * `Message.authority`, so it is replayed like any other input and the policy never runs again.
 */
import type * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type { Unknown } from "../Known.js"
import { Frame as FrameCodec } from "../input/frame.js"
import { compiledOf, decodeProps, type Game, type ServicesOf, type Shape } from "../internal/kernel/game.js"
import { load, named, save, written } from "../internal/kernel/checkpoint.js"
import { alike, type Member, Members, members } from "../internal/kernel/players.js"
import { program, type Program } from "../internal/kernel/program.js"
import { type Fact, type Input, Notes, type State } from "../internal/kernel/records.js"
import type { Confirmed } from "../internal/kernel/timeline.js"
import { replay as replayFormat } from "../internal/formats.js"
import { type Geometry, geometryIn, readTable, Shelf, Table, table } from "../internal/geometry.js"
import { SeedCodec } from "../internal/secret.js"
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

/** Everybody in the match from one tick on. A list that names somebody twice is damaged. */
const change = Schema.Struct({ at: counter, players: Members })
const entry = Schema.Struct({
  frames: Schema.Record(Schema.String, FrameCodec),
  /** What the authority said. */
  told: Schema.optionalKey(Notes),
  /** The fingerprint of this tick's checkpoint, on the ticks the recorder fingerprints. */
  hash: Schema.optionalKey(digest),
  /** A checkpoint, so a replay can start here instead of at the beginning. */
  checkpoint: Schema.optionalKey(Schema.String)
})

const format = Schema.Struct({
  format: Schema.Literal(replayFormat),
  /** The name of the game that can run it. */
  game: text,
  seed: SeedCodec,
  /** The root's props, encoded with their schema. */
  props: Schema.Json,
  /** The tick the first recorded frame advances from. */
  start: counter,
  /** The checkpoint of `start`. Like all others here it only names its geometry. */
  checkpoint: Schema.String,
  /** The geometry that has to come along with the props and the checkpoints, each once. */
  geometry: Schema.optionalKey(Table),
  /** Who came, went, dropped and returned, in tick order. The first one is of the first recorded tick. */
  players: Schema.NonEmptyArray(change),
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
  Values.hash(JSON.parse(named(program, state)) as Values.Json)

export interface RecorderOptions {
  /** The root's props as JSON. Asked for with each snapshot, so props that have no JSON form stop no session. */
  readonly props?: () => Schema.Json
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
  const { props = () => ({}), checkpointInterval = 60 } = options
  if (!Number.isSafeInteger(checkpointInterval) || checkpointInterval < 0) {
    throw new RangeError("Expected a nonnegative checkpoint interval")
  }
  const brought = new Map<string, Geometry>()
  const keep = (all: readonly Geometry[]) => { for (const one of all) brought.set(one.name, one) }
  /** A checkpoint, whose geometry goes with that of all others. */
  const mark = (state: State) => {
    const { text, geometry } = written(program, state)
    keep(geometry)
    return text
  }
  const anchor = mark(start)
  const changes: (typeof change.Type)[] = []
  const ticks: (typeof entry.Type)[] = []
  let last: readonly Member[] | undefined
  return {
    add({ tick, state, input }) {
      if (tick !== start.tick + ticks.length + 1) throw new RangeError(`Expected tick ${start.tick + ticks.length + 1}`)
      if (last === undefined || !alike(last, input.players)) changes.push({ at: tick, players: input.players })
      last = input.players
      const marked = checkpointInterval > 0 && (tick - start.tick) % checkpointInterval === 0
      ticks.push({
        frames: input.frames,
        ...(input.told && { told: input.told }),
        ...(marked && { hash: fingerprint(program, state), checkpoint: mark(state) })
      })
    },
    snapshot(): Recording {
      const [first = { at: start.tick + 1, players: members(start.players) }, ...rest] = changes, given = props()
      keep(geometryIn(given))
      return freeze({
        format: replayFormat, game: program.name, seed: start.seed, props: given,
        start: start.tick, checkpoint: anchor, ...table(brought.values()),
        players: [first, ...rest],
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
 * Read a recording. A recording whose ticks, players or anchors do not line up is rejected.
 *
 * @category Replay
 * @since 1.0.0-alpha.3
 */
export function decode(json: string): Effect.Effect<Recording, InvalidReplay> {
  return Effect.try({
    try() {
      const tape = parse(JSON.parse(json))
      const first = tape.players[0]
      if (first.at !== tape.start + 1) throw new TypeError("The first players must open the recording")
      tape.players.reduce((previous, next) => {
        if (next.at <= previous) throw new TypeError("Players must come and go in tick order")
        return next.at
      }, tape.start)
      if (tape.players.at(-1)!.at > tape.start + tape.ticks.length) throw new TypeError("Players came or went after the last tick")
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

/** Who is in the match on one tick: the newest change at or before it. */
const playersAt = (recording: Recording, tick: number): readonly Member[] =>
  recording.players.findLast(item => item.at <= tick)?.players ?? recording.players[0].players

/** What entered one tick, rebuilt from the recording. Frames are already post-routing, so nothing is routed again. */
const inputAt = (recording: Recording, tick: number): Input => {
  const { frames, told } = recording.ticks[tick - recording.start - 1]!
  return { players: playersAt(recording, tick), frames, ...(told && { told }) }
}

/** Why this game cannot replay the recording, when another one made it. */
const foreign = (name: string, { game }: Recording) =>
  name === game ? undefined : new InvalidReplay({ cause: new TypeError(`Expected ${game}, found ${name}`) })

export interface Position<S extends Shape = Shape> {
  readonly tick: number
  readonly state: State<S["root"], S["model"]>
  /** Ask the root of the game something, as of this tick. */
  readonly read: <A>(what: (root: S["root"]) => A | Effect.Effect<A, Unknown, any>) => A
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
 * Replay a recording over the kernel's tick. The game and the recording are all it needs.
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
      state = load(program, anchor, readTable(recording.geometry))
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
 * Replay a recording from the game alone. A simulation starts no effects, so only the solver of its physics is left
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
      // The recording is frozen, so geometry hangs on a copy of its props.
      const copy = JSON.parse(JSON.stringify(recording.props)) as Schema.Json
      new Shelf(readTable(recording.geometry)).equip(copy, game.name)
      props = decodeProps(compiledOf(game), copy)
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
 * Replay a whole recording and hold it to every anchor it carries. Fails with `Diverged` at the first anchor the game
 * no longer reaches, which names the node and the field. Record with `checkpointInterval: 1` to learn the exact tick.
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
 * Compare two recordings in tick order: where they start, then who was in the match, what each player did and what the authority said. Anchors
 * both carry are compared too, so two runs of a changed game under the same input also part.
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
    const entered = (tape: Recording) => JSON.parse(JSON.stringify(inputAt(tape, tick))) as Values.Json
    const input = Values.diff(entered(expected), entered(actual))
    if (input) return new Diverged({ tick, ...input })
    if (a.checkpoint === undefined || b.checkpoint === undefined) continue
    const state = parted(tick, a.checkpoint, b.checkpoint)
    if (state) return state
  }
  return undefined
}
