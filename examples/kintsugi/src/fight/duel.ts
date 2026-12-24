import { type Input, Message, Scene } from "arcadekit"
import { Phase, System, World } from "arcadekit/ecs"
import { Schema } from "effect"
import { Bit, Duelist, type Pad, together } from "./controls.ts"
import { advance, begin } from "./rules.ts"
import { arena, DuelProps, DuelState, maxGold, maxHealth } from "./model.ts"

class RoundWon extends Message.make("RoundWon", { winner: Schema.Literals([-1, 0, 1]), round: Schema.Int }) {}
class MatchWon extends Message.make("MatchWon", { winner: Schema.Literals([-1, 0, 1]), ticks: Schema.Int }) {}

/** What the hands of both seats hold on this tick. */
class Hands extends Message.make("Hands", { pads: Schema.Tuple([Schema.Int, Schema.Int]) }) {}

const padOf = (input: Input.Values<typeof Duelist>): Pad =>
  (input.Move < 0 || input.Left ? Bit.Left : 0) | (input.Move > 0 || input.Right ? Bit.Right : 0) |
  (input.Lean < 0 || input.Up ? Bit.Up : 0) | (input.Lean > 0 || input.Down ? Bit.Down : 0) |
  (input.Light ? Bit.Light : 0) | (input.Heavy ? Bit.Heavy : 0) | (input.Special ? Bit.Special : 0) |
  (input.Mend ? Bit.Mend : 0) | (input.Grab ? Bit.Grab : 0) | (input.Art ? Bit.Art : 0) | (input.Dash ? Bit.Dash : 0)

/**
 * In a scene that everybody shares, `$.input` holds what anybody does, so the duel could not tell two sticks apart. A
 * system can: `seats` has one entry per member. This one reads the first two at the start of every tick and tells the
 * duel, which fights the tick at once. Anybody after them only watches.
 */
const ReadHands = System.define("ReadHands", { phase: Phase.input, actions: Duelist, sends: [Hands] })
  .make(({ seats: [a, b], send }) => send(new Hands({ pads: [a ? padOf(a.input) : 0, b ? padOf(b.input) : 0] })))

export const Duel = Scene.simulation({
  name: "Duel",
  props: DuelProps,
  model: DuelState,
  input: Duelist,
  accepts: [Hands],
  world: World.define({ components: [], systems: [ReadHands] }),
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
  on: {
    Hands($, { pads: [a, b] }) {
      // Whoever plays against the CPU may use the controls of both seats.
      const pads = $.props.cpu[1] === null ? [together(a, 0), together(b, 0)] as const : [together(a, b), 0] as const
      const { next, events } = advance($.model, $.props, pads, $.random)
      let result = $.set(next)
      for (const event of events) {
        result = event._tag === "RoundWon" ? result.emit(new RoundWon(event)) : result.emit(new MatchWon(event))
      }
      return result
    }
  }
})
