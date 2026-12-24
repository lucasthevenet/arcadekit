import type { Fighter } from "../fight/model.ts"
import { moves, type Move, type MoveId } from "../fight/moves.ts"
import { clamp, type V3 } from "./math.ts"
import type { Build, Pose } from "./skeleton.ts"
import { key, sample, type Ease, type Key } from "./timeline.ts"

/** What an action is performed from. */
export interface Cue {
  /** Ticks since the action began, with the fraction between two ticks. */
  readonly t: number
  /** Ticks of stun that are left, with the fraction. */
  readonly left: number
  readonly fighter: Fighter
  readonly other: Fighter
  /** Where the opponent stands: how far ahead, and how much higher. */
  readonly away: number
  readonly above: number
  /** Height of the feet over the water. */
  readonly y: number
}
/** A pose for every instant of an action. Nothing else decides it, so it is the same on every machine and frame rate. */
export type Act = (cue: Cue) => Pose

export const pose = (base: Pose, ...patches: Partial<Pose>[]): Pose => Object.assign({}, base, ...patches) as Pose
const by = (v: V3, x: number, y: number, z = 0): V3 => [v[0] + x, v[1] + y, v[2] + z]
/** Move the body and what it carries, but not the feet. */
export const shift = (p: Pose, x: number, y: number, z = 0): Pose =>
  ({ ...p, hips: by(p.hips, x, y, z), handL: by(p.handL, x, y, z), handR: by(p.handR, x, y, z) })
/** Move all of it. */
export const carry = (p: Pose, x: number, y: number): Pose =>
  ({ ...shift(p, x, y), pivot: by(p.pivot, x, y), footL: by(p.footL, x, y), footR: by(p.footR, x, y) })

/** `[time, pose, ease, arc]`, where the time is in ticks. */
export type Beat = readonly [at: number, pose: Pose, ease?: Ease, arc?: boolean]
export const clip = (beats: readonly Beat[]): Key[] => beats.map(([at, p, ease, arc]) => key(at, p, ease, arc))

/** Times inside a move, so that its animation follows the frame data when that is tuned. */
export interface Beats {
  /** 0 at the start of the wind-up, 1 at contact. */
  wind(share: number): number
  /** 0 at contact, 1 when it can no longer hit. */
  hold(share: number): number
  /** 0 when it can no longer hit, 1 at the end. */
  rest(share: number): number
  /** The nth time it can hit, from 0. Fractions lie between two hits. */
  hit(n: number): number
}
const beatsOf = (m: Move): Beats => ({
  wind: s => m.startup * s,
  hold: s => m.startup + m.active * s,
  rest: s => m.startup + m.active + m.recovery * s,
  hit: n => m.startup + (m.repeat?.every ?? 0) * n
})

/** While a short attack carries the body forward the feet step, the leading one first, instead of sliding. */
function stepped(p: Pose, { step }: Move, t: number): Pose {
  if (!step || step.distance > 0.7) return p
  const way = (t - step.from) / (step.to - step.from)
  const high = Math.min(0.07, 0.03 + step.distance * 0.1)
  const lift = (foot: V3, from: number) => foot[1] > 0.03 ? 0 : high * Math.sin(Math.PI * clamp((way - from) / 0.7))
  const [lead, rear] = [lift(p.footL, 0), lift(p.footR, 0.3)]
  return {
    ...p, footL: by(p.footL, 0, lead), footR: by(p.footR, 0, rear), soleL: by(p.soleL, lead * 4, 0), soleR: by(p.soleR, rear * 4, 0)
  }
}
/** A move played from keys. Its clip is made once, when it is first seen. */
export function performed(build: Build, look: 0 | 1, id: MoveId, make: (at: Beats) => readonly Beat[]): Act {
  let keys: Key[] | undefined
  const move = moves[look][id]
  const whip = Math.min(1.6, move.startup / 8)
  return ({ t }) => stepped(sample(build, keys ??= clip(make(beatsOf(move))), t, whip), move, t)
}
/** A stance played once from keys, holding the last one. */
export function acted(build: Build, make: () => readonly Beat[], whip = 1): Act {
  let keys: Key[] | undefined
  return ({ t }) => sample(build, keys ??= clip(make()), t, whip)
}
/** A stance stretched over as long as the fighter is stunned. Its keys run from 0 to 1. */
export function spread(build: Build, atLeast: number, make: () => readonly Beat[]): Act {
  let keys: Key[] | undefined
  return ({ t, left }) => sample(build, keys ??= clip(make()), t / Math.max(atLeast, t + left), 0)
}
