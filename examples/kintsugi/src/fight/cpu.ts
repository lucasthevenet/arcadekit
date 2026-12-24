import { Bit, type Pad } from "./controls.ts"
import { busy, look } from "./cpu/mind.ts"
import { feel, notice } from "./cpu/notice.ts"
import { choose } from "./cpu/plans.ts"
import { play } from "./cpu/play.ts"
import { Ahead } from "./cpu/routes.ts"
import type { DuelState, Level, Look, Mind } from "./model.ts"

const hands = 0x7ff

export interface Thought {
  readonly pad: Pad
  readonly mind: Mind
}

/**
 * Think for one tick: notice, decide, and hold the buttons a player would. The result is what a pair of hands holds,
 * and the mind to remember until the next tick.
 */
export function think(state: DuelState, seat: Look, level: Level, roll: () => number): Thought {
  const s = look(state, seat, level, roll)
  const { mind, foe, me } = s
  if (state.freeze === 0) mind.ticks--
  const guards = s.noticed && (foe.action === "block" || foe.action === "crouchBlock")
  if (guards) mind.turtle = Math.min(100, mind.turtle + 2)
  else if (state.tick % 6 === 0) mind.turtle = Math.max(0, mind.turtle - 1)
  // Nobody lowers a guard that has just gone up against something.
  const wary = mind.plan === "cover" && (me.action === "block" || me.action === "crouchBlock")
  if (!feel(s) && !notice(s) && mind.ticks <= 0 && !busy(me) && !wary) choose(s)
  const wish = play(s)
  const ahead = (wish & Ahead) === 0 ? 0 : s.side === 1 ? Bit.Right : Bit.Left
  return { pad: wish & hands | ahead, mind }
}

/** A CPU that plays from outside the duel, such as the far end of a match over a network. It remembers its own mind. */
export function sparring(seat: Look, level: Level, roll: () => number, mind: Mind): (state: DuelState) => Pad {
  let memory = mind
  return state => {
    if (state.phase !== "fight") return 0
    const minds: DuelState["minds"] = seat === 0 ? [memory, state.minds[1]] : [state.minds[0], memory]
    const thought = think({ ...state, minds }, seat, level, roll)
    memory = thought.mind
    return thought.pad
  }
}
