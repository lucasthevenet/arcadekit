/** What a session writes down while it runs. To read a recording and play it again is `replay/recording.ts`, which no session needs. */
import type * as Schema from "effect/Schema"
import type { Recording } from "../../replay/recording.js"
import { freeze } from "../data.js"
import { replay as replayFormat } from "../formats.js"
import { type Geometry, geometryIn, table } from "../geometry.js"
import { hash, type Json } from "../values.js"
import { named, written } from "./checkpoint.js"
import { alike, type Member, members } from "./players.js"
import type { Program } from "./program.js"
import type { State } from "./records.js"
import type { Confirmed } from "./timeline.js"

/**
 * The fingerprint of a commit, read from its checkpoint.
 *
 * @category Replay
 * @since 1.0.0-alpha.3
 */
export const fingerprint = (program: Program, state: State): string =>
  hash(JSON.parse(named(program, state)) as Json)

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
  const changes: Recording["players"][number][] = []
  const ticks: Recording["ticks"][number][] = []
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
