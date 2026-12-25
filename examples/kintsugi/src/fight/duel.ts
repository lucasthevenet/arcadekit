import { type Input, Message, Scene } from "arcadekit"
import { Schema } from "effect"
import { Bit, Duelist, type Pad, together } from "./controls.ts"
import { advance, begin } from "./rules.ts"
import { arena, DuelProps, DuelState, maxGold, maxHealth } from "./model.ts"

class RoundWon extends Message.make("RoundWon", { winner: Schema.Literals([-1, 0, 1]), round: Schema.Int }) {}
class MatchWon extends Message.make("MatchWon", { winner: Schema.Literals([-1, 0, 1]), ticks: Schema.Int }) {}

/** What a member holds on this tick. A seat that nobody has taken holds nothing. */
const padOf = (input?: Input.Values<typeof Duelist>): Pad => !input ? 0 :
  (input.Move < 0 || input.Left ? Bit.Left : 0) | (input.Move > 0 || input.Right ? Bit.Right : 0) |
  (input.Lean < 0 || input.Up ? Bit.Up : 0) | (input.Lean > 0 || input.Down ? Bit.Down : 0) |
  (input.Light ? Bit.Light : 0) | (input.Heavy ? Bit.Heavy : 0) | (input.Special ? Bit.Special : 0) |
  (input.Mend ? Bit.Mend : 0) | (input.Grab ? Bit.Grab : 0) | (input.Art ? Bit.Art : 0) | (input.Dash ? Bit.Dash : 0)

export const Duel = Scene.simulation({
  name: "Duel",
  props: DuelProps,
  model: DuelState,
  input: Duelist,
  shares: ({ model }) => model,
  emits: [RoundWon, MatchWon],
  invariants: {
    InArena: ({ model }) => model.fighters.every(f => Math.abs(f.x) <= arena.half + 1e-9 && f.y >= 0),
    Health: ({ model }) =>
      model.fighters.every(f => f.health >= 0 && f.fracture >= 0 && f.health + f.fracture <= maxHealth),
    Gold: ({ model }) => model.fighters.every(f => f.gold >= 0 && f.gold <= maxGold)
  }
})

export const DuelLogic = Duel.logic({
  init: ({ props }) => begin(props),
  // Both fight in one scene, because two blows on the same tick must both land. Anybody after the first two only watches.
  step($) {
    const [a, b] = [padOf($.seats[0]?.input), padOf($.seats[1]?.input)]
    // Whoever plays against the CPU may use the controls of both seats.
    const pads = $.props.cpu[1] === null ? [together(a, 0), together(b, 0)] as const : [together(a, b), 0] as const
    const { next, events } = advance($.model, $.props, pads, $.random)
    let result = $.set(next)
    for (const event of events) {
      result = event._tag === "RoundWon" ? result.emit(new RoundWon(event)) : result.emit(new MatchWon(event))
    }
    return result
  }
})
