import { Schema } from "effect"
import { attackOf } from "../fight/bout.ts"
import type { DuelState, Look } from "../fight/model.ts"
import { type MoveId, moveIds, moves } from "../fight/moves.ts"

/** What training remembers of the first seat: the newest inputs, and the last move with who made it. */
export const Drill = Schema.Struct({
  inputs: Schema.Array(Schema.Struct({ held: Schema.Int, ticks: Schema.Int })),
  move: Schema.NullOr(Schema.Struct({ look: Schema.Literals([0, 1]), id: Schema.Literals(moveIds) }))
})
export type Drill = typeof Drill.Type
export const undrilled: Drill = { inputs: [], move: null }

const lines = 11
/** A line for every change of the controls, with the ticks it was held for. */
export function drilled(drill: Drill, duel: DuelState): Drill {
  const held = duel.held[0]
  const [now, ...older] = drill.inputs
  const inputs = now?.held === held
    ? [{ held, ticks: Math.min(99, now.ticks + 1) }, ...older]
    : [{ held, ticks: 1 }, ...drill.inputs].slice(0, lines)
  const id = attackOf(duel.fighters[0])
  return { inputs, move: id ? { look: duel.fighters[0].look, id } : drill.move }
}

/**
 * The frame data people train with. `hit` and `guard` are the ticks by which the attacker can act before a rival who
 * stands on the water, counted from the last blow of the move. Some moves have no such number, and say why instead.
 */
export function frames(look: Look, id: MoveId) {
  const { active, blockstun, fells, guard, hitstun, launch, recovery, repeat, shot, startup } = moves[look][id]
  const left = active - (repeat ? repeat.every * repeat.times : 0) + recovery
  const airborne = id === "airLight" || id === "airHeavy" || id === "dive"
  const varies = airborne ? "by height" : shot ? "by distance" : undefined
  return {
    startup, active, recovery,
    hit: fells ? "floors" : launch && !airborne ? "lifts" : varies ?? hitstun - left,
    guard: guard === "none" ? "never" : varies ?? blockstun - left
  }
}
