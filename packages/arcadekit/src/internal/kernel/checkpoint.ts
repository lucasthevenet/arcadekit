/** A checkpoint: one commit of a game as text. */
import * as Schema from "effect/Schema"
import { InvalidCheckpoint, MissingEngine } from "../errors.js"
import { checkpoint as checkpointFormat } from "../formats.js"
import { type Geometry, key, readTable, Shelf, Table, table } from "../geometry.js"
import { textOf } from "../json.js"
import { Players } from "./players.js"
import type { Program } from "./program.js"
import type { State } from "./records.js"

const envelope = Schema.Struct({
  format: Schema.Literal(checkpointFormat),
  game: Schema.String.check(Schema.isNonEmpty()),
  /** The version of the rules. Other rules would go on from here in another way than the match did. */
  version: Schema.Int.check(Schema.isGreaterThan(0)),
  tick: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER - 1 })),
  seed: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff })),
  /** Whoever is in the match, in slot order. */
  players: Players,
  tree: Schema.Json,
  /** What the tree names and no `make` gives. */
  geometry: Schema.optionalKey(Table)
})
export type Envelope = typeof envelope.Type

const parse = Schema.decodeUnknownSync(envelope, { onExcessProperty: "error" })

const commitOf = (program: Program, state: State) => ({
  format: checkpointFormat, game: program.name, version: program.compiled.version, tick: state.tick, seed: state.seed,
  players: state.players, tree: program.encode(state)
})

/** A commit as text that only names its geometry. That is all that a fingerprint is about. */
export const named = (program: Program, state: State): string => JSON.stringify(commitOf(program, state))

/** The same text, and the geometry that has to come along with it. */
export function written(program: Program, state: State) {
  const commit = commitOf(program, state), text = JSON.stringify(commit)
  // Most games have none, and to look for the key in the text costs next to nothing.
  return { commit, text, geometry: text.includes(key) ? program.geometry(state, commit.tree) : [] }
}

/**
 * Write one commit down.
 *
 * @category Checkpoints
 * @since 1.0.0-alpha.3
 */
export function save(program: Program, state: State): string {
  const { commit, text, geometry } = written(program, state)
  return geometry.length === 0 ? text : JSON.stringify({ ...commit, ...table(geometry) })
}

/**
 * Read a commit back. `beside` is geometry that came along in another way than in the checkpoint. Throws `InvalidCheckpoint`
 * for one that no tick of this game could have left behind.
 *
 * @category Checkpoints
 * @since 1.0.0-alpha.3
 */
export function load(program: Program, checkpoint: string, beside: readonly Geometry[] = []): State {
  try {
    const { game, version, tick, seed, players, tree, geometry } = parse(JSON.parse(checkpoint))
    if (game !== program.name) throw new TypeError(`expected ${program.name}, found ${game}`)
    const { version: own } = program.compiled
    if (version !== own) throw new TypeError(`expected version ${own} of ${game}, found version ${version}`)
    const state = program.decode(tree, players, seed, checkpoint.includes(key) ? new Shelf([...beside, ...readTable(geometry)]) : undefined)
    if (state.tick !== tick) throw new TypeError(`the tree is of tick ${state.tick}, not ${tick}`)
    // Everyone who is there at the start joins the tree on the first tick.
    const joined = tick === 0 ? [] : players
    if (textOf(state.game.image.players) !== textOf(joined)) throw new TypeError("the tree is of other players")
    return state
  } catch (cause) {
    throw cause instanceof InvalidCheckpoint || cause instanceof MissingEngine ? cause : new InvalidCheckpoint({ cause })
  }
}
