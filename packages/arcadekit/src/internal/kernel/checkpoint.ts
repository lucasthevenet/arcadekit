/** A checkpoint: one commit of a game as text. */
import * as Schema from "effect/Schema"
import { InvalidCheckpoint, MissingEngine } from "../errors.js"
import { checkpoint as checkpointFormat } from "../formats.js"
import { textOf } from "../json.js"
import type { Program } from "./program.js"
import type { State } from "./records.js"

const envelope = Schema.Struct({
  format: Schema.Literal(checkpointFormat),
  game: Schema.String.check(Schema.isNonEmpty()),
  tick: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER - 1 })),
  seed: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff })),
  /** Whoever is in the match, in slot order. */
  roster: Schema.Array(Schema.String).check(Schema.isUnique()),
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
  format: checkpointFormat, game: program.name, tick: state.tick, seed: state.seed, roster: state.roster,
  tree: program.encode(state)
})

/**
 * Read a commit back. Throws `InvalidCheckpoint` for one that no tick of this game could have left behind.
 *
 * @category Checkpoints
 * @since 1.0.0-alpha.3
 */
export function load(program: Program, checkpoint: string): State {
  try {
    const { game, tick, seed, roster, tree } = parse(JSON.parse(checkpoint))
    if (game !== program.name) throw new TypeError(`expected ${program.name}, found ${game}`)
    const state = program.decode(tree, roster, seed)
    if (state.tick !== tick) throw new TypeError(`the tree is of tick ${state.tick}, not ${tick}`)
    // Everyone who is there at the start joins the tree on the first tick.
    const joined = tick === 0 ? [] : roster
    if (textOf(state.game.image.roster) !== textOf(joined)) throw new TypeError("the tree is of other members")
    return state
  } catch (cause) {
    throw cause instanceof InvalidCheckpoint || cause instanceof MissingEngine ? cause : new InvalidCheckpoint({ cause })
  }
}
