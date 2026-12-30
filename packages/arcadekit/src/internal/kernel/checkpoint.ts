/** A checkpoint: one commit of a game as text. */
import * as Schema from "effect/Schema"
import { InvalidCheckpoint, MissingEngine } from "../errors.js"
import { checkpoint as checkpointFormat } from "../formats.js"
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
  tree: Schema.Json
})
export type Envelope = typeof envelope.Type

const parse = Schema.decodeUnknownSync(envelope, { onExcessProperty: "error" })

/**
 * Write one commit down.
 *
 * @category Checkpoints
 * @since 1.0.0-alpha.3
 */
export const save = (program: Program, state: State): string => JSON.stringify({
  format: checkpointFormat, game: program.name, version: program.compiled.version, tick: state.tick, seed: state.seed,
  players: state.players, tree: program.encode(state)
})

/**
 * Read a commit back. Throws `InvalidCheckpoint` for one that no tick of this game could have left behind.
 *
 * @category Checkpoints
 * @since 1.0.0-alpha.3
 */
export function load(program: Program, checkpoint: string): State {
  try {
    const { game, version, tick, seed, players, tree } = parse(JSON.parse(checkpoint))
    if (game !== program.name) throw new TypeError(`expected ${program.name}, found ${game}`)
    const { version: own } = program.compiled
    if (version !== own) throw new TypeError(`expected version ${own} of ${game}, found version ${version}`)
    const state = program.decode(tree, players, seed)
    if (state.tick !== tick) throw new TypeError(`the tree is of tick ${state.tick}, not ${tick}`)
    // Everyone who is there at the start joins the tree on the first tick.
    const joined = tick === 0 ? [] : players
    if (textOf(state.game.image.players) !== textOf(joined)) throw new TypeError("the tree is of other players")
    return state
  } catch (cause) {
    throw cause instanceof InvalidCheckpoint || cause instanceof MissingEngine ? cause : new InvalidCheckpoint({ cause })
  }
}
