import type { DuelState } from "../fight/model.ts"
import type { Shot } from "../render/shot.ts"
import { between } from "../rig/moment.ts"
import type { Comfort } from "./effects.ts"
import { createFilm } from "./film.ts"

/** Ticks before and after the last blow. */
const before = 110
const after = 90

/**
 * Remembers the end of the round. The state of a tick is a value that nobody changes, so keeping it is all it takes to
 * show it again: no recording of the picture, and nothing to restore in the simulation.
 */
export function createTape() {
  let tape: DuelState[] = []
  return {
    /** Takes the ticks that are confirmed, in order. Over a network some of them may be missing. */
    record(duel: DuelState) {
      switch (duel.phase) {
        case "enter":
        case "ready":
        case "whole":
          tape = []
          return
        case "fight":
          tape.push(duel)
          while (tape[0]!.tick < duel.tick - before) tape.shift()
          return
        case "broken":
          if (duel.phaseTick <= after) tape.push(duel)
          return
        case "over":
          return
        default:
          duel.phase satisfies never
      }
    },
    /** The last blow, over and over, from another side each time. */
    replay: () => tape.length > 30 ? createReplay(tape) : undefined
  }
}

function createReplay(tape: readonly DuelState[]) {
  const [first, end] = [tape[0]!.tick, tape.at(-1)!.tick]
  const blow = tape.find(duel => duel.phase === "broken")?.tick ?? first
  let film = createFilm()
  let now = first
  let take = 0
  let seconds = 0
  return (step: number, aspect: number, comfort?: Comfort): Shot => {
    // Real time until just before the blow, then slow enough to see the shards.
    const away = now - blow
    const speed = away < -22 ? 0.9 : away < 30 ? 0.16 : 0.4
    now += step * 60 * speed
    seconds += step * speed
    if (now >= end) {
      film = createFilm()
      now = first
      take++
      seconds = 0
    }
    const next = tape.findIndex(duel => duel.tick > now)
    const [then, duel] = [tape[next - 1]!, tape[next]!]
    const alpha = (now - then.tick) / (duel.tick - then.tick)
    return film.shoot({
      duel, alpha, at: between(then, duel, alpha), step: step * speed, seconds, aspect, screen: "results", take
    }, comfort)
  }
}
