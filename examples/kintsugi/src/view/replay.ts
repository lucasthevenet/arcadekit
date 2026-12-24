import type { DuelState } from "../fight/model.ts"
import type { Shot } from "../render/shot.ts"
import { mix } from "../rig/math.ts"
import type { Comfort } from "./effects.ts"
import { createFilm } from "./film.ts"
import type { Moment } from "../rig/moment.ts"

const before = 110
const after = 90

/**
 * Remembers the end of the round. The state of a tick is a value that nobody changes, so keeping it is all it takes to
 * show it again: no recording of the picture, and nothing to restore in the simulation.
 */
export function createTape() {
  let tape: DuelState[] = []
  return {
    record(duel: DuelState) {
      // A rollback replaces the ticks it corrected.
      while (tape.length > 0 && tape.at(-1)!.tick >= duel.tick) tape.pop()
      if (duel.phase === "fight") {
        if (duel.phaseTick <= 1) tape = []
        tape.push(duel)
        if (tape.length > before) tape.shift()
      } else if (duel.phase === "broken" && duel.phaseTick <= after) tape.push(duel)
    },
    clear() {
      tape = []
    },
    /** The last blow, over and over, from another side each time. */
    replay: () => tape.length > 30 ? createReplay(tape) : undefined
  }
}

function createReplay(tape: readonly DuelState[]) {
  const blow = Math.max(1, tape.findIndex(duel => duel.phase === "broken"))
  let film = createFilm()
  let head = 1
  let take = 0
  let seconds = 0
  return (step: number, aspect: number, comfort?: Comfort): Shot => {
    // Real time until just before the blow, then slow enough to see the shards.
    const away = head - blow
    const speed = away < -22 ? 0.9 : away < 30 ? 0.16 : 0.4
    head += step * 60 * speed
    if (head >= tape.length - 1) {
      head = 1
      take++
      film = createFilm()
    }
    const i = Math.floor(head)
    const [then, duel] = [tape[i - 1]!, tape[i]!]
    const alpha = head - i
    const spot = (seat: 0 | 1) => ({
      x: mix(then.fighters[seat].x, duel.fighters[seat].x, alpha), y: mix(then.fighters[seat].y, duel.fighters[seat].y, alpha)
    })
    seconds += step * speed
    const moment: Moment = { duel, alpha, at: [spot(0), spot(1)], step: step * speed, seconds, aspect, screen: "results", take }
    return film.shoot(moment, comfort)
  }
}
