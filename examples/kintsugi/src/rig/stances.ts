import type { Stance } from "../fight/model.ts"
import { gaits, prejump } from "../fight/moves.ts"
import { carry, pose, shift, type Act } from "./acts.ts"
import { stride, type Gait } from "./gait.ts"
import { clamp, mix, smooth } from "./math.ts"
import { mixPose, type Pose } from "./skeleton.ts"

/** One act per stance. Getting up is `wake`, because a move is called `rise` too. */
export type Stances = Readonly<Record<Exclude<Stance, "rise"> | "wake", Act>>

export const wave = (t: number, period: number, at = 0) => Math.sin((t / period + at) * 2 * Math.PI)

/** Standing still is never quite still: the chest fills, the hands follow late, the weight wanders. */
interface Breath {
  readonly period: number
  readonly size: number
}
export function breathing(p: Pose, t: number, { period, size }: Breath): Pose {
  const breath = wave(t, period) * size
  const late = wave(t, period, -0.1) * size
  const drift = wave(t, period * 2.1) * size
  const q = shift(p, drift * 0.008, breath * 0.009)
  return pose(q, {
    spine: [p.spine[0] - breath * 0.03, p.spine[1] + drift * 0.02, p.spine[2] + drift * 0.012],
    head: [p.head[0] + late * 0.02, p.head[1] + drift * 0.03, p.head[2]],
    handL: [q.handL[0] + late * 0.008, q.handL[1] + late * 0.014, q.handL[2]],
    handR: [q.handR[0] - late * 0.01, q.handR[1] + late * 0.02, q.handR[2]]
  })
}

/** A walk whose steps are as long as the ground covered, forwards or back. */
export function walking(look: 0 | 1, ahead: Pose, back: Pose, gait: Gait, retreat: Gait): Act {
  return ({ t, fighter }) => {
    const forward = fighter.vx * fighter.facing >= 0
    const usual = forward ? gaits[look].walk : gaits[look].back
    const speed = Math.abs(fighter.vx) || usual
    const g = forward ? gait : retreat
    // A slow walk takes shorter steps.
    const size = clamp(speed / usual, 0.55, 1.1)
    const cycle = g.cycle * size
    return stride(forward ? ahead : back, { ...g, cycle }, (forward ? 1 : -1) * t * speed + cycle * 0.34)
  }
}

interface Leap {
  readonly squat: Pose
  readonly rising: Pose
  readonly top: Pose
  readonly falling: Pose
}
/** The arc of a jump, read from the speed, so it fits however long the fall is. */
export function jumping(look: 0 | 1, guard: Pose, leap: Leap): Act {
  const { jump, leap: across } = gaits[look]
  return ({ t, y, fighter }) => {
    if (t < prejump && y <= 0) return mixPose(guard, leap.squat, smooth(0, prejump, t + 1))
    const up = fighter.vy / jump
    const air = up > 0
      ? mixPose(leap.top, leap.rising, smooth(0.1, 0.8, up))
      : mixPose(leap.top, leap.falling, smooth(0.05, 0.6, -up))
    const p = mixPose(leap.squat, air, smooth(prejump - 1.5, prejump + 5, t))
    return pose(p, { whirl: [clamp(-fighter.vx * fighter.facing / across, -1, 1) * 0.16, 0, 0] })
  }
}

/** A guard that gives when a blow lands on it and comes back. */
export const guarding = (p: Pose, give: number): Act => ({ t, left }) => {
  const recoil = left > 0 ? Math.exp(-t / 5) * smooth(0, 6, left) * give : 0
  const q = shift(p, -0.09 * recoil + wave(t, 90) * 0.003, -0.05 * recoil)
  return pose(q, {
    spine: [p.spine[0] - 0.22 * recoil, p.spine[1], p.spine[2]],
    hipTurn: [p.hipTurn[0] - 0.12 * recoil, p.hipTurn[1] - 0.12 * recoil, p.hipTurn[2]],
    handL: [q.handL[0] - 0.06 * recoil, q.handL[1] + 0.03 * recoil, q.handL[2]]
  })
}

/** Thrown into the first pose at once, then through the second and back to the guard as the stun ends. */
export const reeling = (guard: Pose, struck: Pose, settle: Pose): Act => ({ t, left, fighter }) => {
  const u = t / Math.max(8, t + left)
  // Every other blow throws the head the other way.
  const side = fighter.turn % 2 ? 1 : -1
  const p = u < 0.4 ? mixPose(struck, settle, smooth(0.02, 0.4, u)) : mixPose(settle, guard, smooth(0.4, 1, u))
  const twist = side * 0.22 * (1 - smooth(0, 0.7, u))
  return pose(p, {
    head: [p.head[0], p.head[1] + twist, p.head[2] - twist * 0.8],
    spine: [p.spine[0], p.spine[1] + twist * 0.7, p.spine[2]]
  })
}

/**
 * Turns over with the speed of the fall: laid flat at the top, shoulders first on the way down. The middle of the body
 * sinks towards the point that the fight calls the feet, so it meets the water when the fight says so.
 */
export const tumbling = (blown: Pose, flat: number): Act => ({ t, y, fighter }) => {
  const falling = 1 - smooth(-0.12, 0.15, fighter.vy)
  const near = 1 - smooth(0, 0.75, y)
  const over = mix(0.5 + 1.0 * falling + 0.3 * smooth(0.02, 0.12, -fighter.vy), Math.PI / 2, near * falling)
  const flail = Math.sin(t * 0.32) * Math.exp(-t / 60)
  const h = mix(blown.hips[1] - 0.2 * falling, flat, near * smooth(0.3, 0.9, falling))
  const p = carry(blown, 0, h - blown.hips[1])
  return pose(p, {
    whirl: [over, 0.25 * Math.sin(t * 0.05), 0],
    handL: [p.handL[0] - 0.1 * flail, p.handL[1] + 0.12 * flail, p.handL[2]],
    handR: [p.handR[0] + 0.14 * flail, p.handR[1] - 0.1 * flail, p.handR[2]],
    footL: [p.footL[0] + 0.08 * flail, p.footL[1] + 0.1 * flail, p.footL[2]],
    footR: [p.footR[0] - 0.12 * flail, p.footR[1], p.footR[2]]
  })
}
