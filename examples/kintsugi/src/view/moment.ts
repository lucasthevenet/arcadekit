import type { DuelState } from "../fight/model.ts"

/** Which screen of the game is up. The title and setup screens leave room for a menu beside the fight. */
export type Curtain = "title" | "setup" | "duel" | "pause" | "photo" | "results"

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
  /** `duel` when it is left out. */
  readonly screen?: Curtain
  /** Set while the end of the round is shown again. Each repeat counts one up and is filmed from another side. */
  readonly take?: number
  /** Width of the picture over its height. 16:9 when it is left out. */
  readonly aspect?: number
}
