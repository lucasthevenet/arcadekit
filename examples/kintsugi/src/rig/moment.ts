import type { DuelState } from "../fight/model.ts"
import type { Screen } from "../game/menu.ts"

/** The instant between two ticks that a frame shows. Everything in `view/` and `rig/` is computed from this. */
export interface Moment {
  readonly duel: DuelState
  /** 0..1, how far the frame is from the previous tick to this one. */
  readonly alpha: number
  /** Where the fighters stand, already interpolated. */
  readonly at: readonly [{ readonly x: number; readonly y: number }, { readonly x: number; readonly y: number }]
  /** Real seconds since the last frame, and since the match began. */
  readonly step: number
  readonly seconds: number
  /** `duel` when it is left out. */
  readonly screen?: Screen
  /** Set while the end of the round is shown again. Each repeat counts one up and is filmed from another side. */
  readonly take?: number
  /** The duel stands still. Nothing new may be thrown, and what is in the air goes on. */
  readonly paused?: boolean
  /** Width of the picture over its height. 16:9 when it is left out. */
  readonly aspect?: number
}
