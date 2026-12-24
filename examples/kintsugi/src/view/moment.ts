import type { DuelState } from "../fight/model.ts"

/** The instant between two ticks that a frame shows. Everything in `view/` and `rig/` is computed from this. */
export interface Moment {
  readonly duel: DuelState
  /** 0..1, how far the frame is from the previous tick to this one. */
  readonly alpha: number
  /** Where the fighters stand, already interpolated. */
  readonly at: readonly [{ readonly x: number; readonly y: number }, { readonly x: number; readonly y: number }]
  /** Real seconds since the last frame, and since the view was mounted. */
  readonly step: number
  readonly seconds: number
}
