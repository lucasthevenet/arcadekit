import type { DuelState } from "../fight/model.ts"
import type { Screen } from "../game/menu.ts"

export interface Spot {
  readonly x: number
  readonly y: number
}

/** The instant between two ticks that a frame shows. Everything in `view/` and `rig/` is computed from this. */
export interface Moment {
  readonly duel: DuelState
  /** 0..1, how far the frame is from the previous tick to this one. */
  readonly alpha: number
  /** Where the fighters stand, already interpolated. */
  readonly at: readonly [Spot, Spot]
  /** Seconds the fight went on since the last frame. It is 0 in a pause, so nothing new is thrown. */
  readonly step: number
  /** Seconds since the film began. They go on in a pause, for the weather, the lake and what is in the air. */
  readonly seconds: number
  /** `duel` when it is left out. */
  readonly screen?: Screen
  /** Set while the end of the round is shown again. Each repeat counts one up and is filmed from another side. */
  readonly take?: number
  /** Width of the picture over its height. 16:9 when it is left out. */
  readonly aspect?: number
}

/** Seconds on the clock of the duel. A pause stops it, so whatever holds still with the fighters moves by this one. */
export const duelClock = ({ duel, alpha }: Moment) => (duel.tick + alpha) / 60

/** Where both stand when a frame is `t` of the way, 0..1, from one state of the duel to a later one. */
export function between(then: DuelState, now: DuelState, t: number): Moment["at"] {
  const spot = (seat: 0 | 1): Spot => {
    const [a, b] = [then.fighters[seat], now.fighters[seat]]
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
  }
  return [spot(0), spot(1)]
}
