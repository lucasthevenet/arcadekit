import { Message, Player, Scene } from "arcadekit"
import { Schema } from "effect"
import { Bit, Duelist } from "./controls.ts"
import { advance, begin } from "./rules.ts"
import { arena, DuelProps, DuelState, Look, maxGold, maxHealth } from "./model.ts"

/** What one member's hands did on this tick. */
class Sampled extends Message.make("Sampled", { seat: Look, held: Schema.Int }) {}
export class RoundWon extends Message.make("RoundWon", { winner: Schema.Literals([-1, 0, 1]), round: Schema.Int }) {}
export class MatchWon extends Message.make("MatchWon", { winner: Schema.Literals([-1, 0, 1]), ticks: Schema.Int }) {}

/** Every member has reported, so this tick can be fought. */
class Beat extends Message.make("Beat") {}

/**
 * A scene without a player key hears every member at once, so the duel cannot tell two sticks apart. One small scene
 * per member reads that member's controls and reports them.
 *
 * Parents step before their children, and what a child emits arrives after every scene has stepped, still in the same
 * tick. The duel therefore has no `step`. A drum that sits after the hands beats once per tick, and the duel fights
 * the tick when it hears the drum. No input is a tick late.
 */
export const Hands = Scene.simulation({
  name: "Hands", key: Player.Id, props: Schema.Struct({ seat: Look }), input: Duelist, emits: [Sampled]
})
const HandsLogic = Hands.logic({
  step($) {
    const { input } = $
    const move = (input.Move < 0 ? Bit.Left : 0) | (input.Move > 0 ? Bit.Right : 0)
    const held = move | (input.Up ? Bit.Up : 0) | (input.Down ? Bit.Down : 0) | (input.Light ? Bit.Light : 0) |
      (input.Heavy ? Bit.Heavy : 0) | (input.Special ? Bit.Special : 0) | (input.Mend ? Bit.Mend : 0) |
      (input.Grab ? Bit.Grab : 0) | (input.Art ? Bit.Art : 0) | (input.Dash ? Bit.Dash : 0)
    return held ? $.emit(new Sampled({ seat: $.props.seat, held })) : $
  }
})

const Drum = Scene.simulation({ name: "Drum", emits: [Beat] })
const DrumLogic = Drum.logic({ step: $ => $.emit(new Beat()) })

export const Duel = Scene.simulation({
  name: "Duel",
  props: DuelProps,
  model: Schema.Struct({ ...DuelState.fields, hands: Schema.Tuple([Schema.Int, Schema.Int]) }),
  shares: ({ model }) => model,
  emits: [RoundWon, MatchWon],
  invariants: {
    InArena: ({ model }) => model.fighters.every(f => Math.abs(f.x) <= arena.half + 1e-9 && f.y >= 0),
    Health: ({ model }) => model.fighters.every(f => f.health >= 0 && f.fracture >= 0 && f.health + f.fracture <= maxHealth),
    Gold: ({ model }) => model.fighters.every(f => f.gold >= 0 && f.gold <= maxGold)
  }
})

export const DuelLogic = Duel.logic({
  uses: [Hands, Drum],
  // The first two members of the room fight. Anybody after them only watches.
  children: ({ players }) => ({
    hands: ([0, 1] as const).flatMap(seat => {
      const key = players[seat]
      return key === undefined ? [] : [Scene.child(HandsLogic, { key, props: { seat } })]
    }),
    drum: Scene.child(DrumLogic)
  }),
  init: ({ props }) => ({ ...begin(props), hands: [0, 0] }),
  on: {
    Hands: {
      Sampled($, { seat, held }) {
        const [a, b] = $.model.hands
        return $.evolve({ hands: seat === 0 ? [held, b] : [a, held] })
      }
    },
    Drum: {
      Beat($) {
        const { hands, ...state } = $.model
        const { next, events } = advance(state, $.props, hands, $.random)
        let result = $.set({ ...next, hands: [0, 0] })
        for (const event of events) {
          result = event._tag === "RoundWon" ? result.emit(new RoundWon(event)) : result.emit(new MatchWon(event))
        }
        return result
      }
    }
  }
})
