import type { Camera } from "../render/shot.ts"
import { mix, mix3, type V3 } from "../rig/math.ts"
import { duelClock, type Moment } from "../rig/moment.ts"
import { staging, type Goal } from "./staging.ts"

export interface Framing {
  readonly camera: Camera
  /** The view changed at once, so nothing may be blended with the frame before. */
  readonly cut: boolean
}

/** Smooth noise in -1..1 that never repeats within a match. */
const tremor = (t: number, lane: number) =>
  (Math.sin(t * 41 + lane * 7.1) + Math.sin(t * 67.3 + lane * 3.7) * 0.6 + Math.sin(t * 23.7 + lane * 11.3) * 0.8) / 2.4

/** The lens never goes under the lake. */
const surface = 0.09
export function orbit(target: V3, yaw: number, pitch: number, distance: number): V3 {
  const level = Math.cos(pitch) * distance
  return [target[0] + Math.sin(yaw) * level, Math.max(surface, target[1] + Math.sin(pitch) * distance), target[2] + Math.cos(yaw) * level]
}

/**
 * Films the duel. It glides towards what the staging asks for and cuts when the staging begins another take. It moves on
 * the clock of the duel, so it holds as still as the fighters in a pause.
 */
export function createDirector() {
  let now: Goal | undefined
  let seen = 0
  /** How far the lens has leaned in after a heavy blow. */
  let punch = 0
  return (moment: Moment, shake: number): Framing => {
    const { duel, step } = moment
    const seconds = duelClock(moment)
    const goal = staging(moment)
    const cut = now?.take !== goal.take
    if (!now || cut) now = goal
    else {
      const k = 1 - Math.exp(-goal.pace * step)
      now = {
        ...goal, target: mix3(now.target, goal.target, k), yaw: mix(now.yaw, goal.yaw, k), pitch: mix(now.pitch, goal.pitch, k),
        distance: mix(now.distance, goal.distance, k), fov: mix(now.fov, goal.fov, k), roll: mix(now.roll, goal.roll, k)
      }
    }
    for (const impact of duel.impacts) {
      if (impact.id <= seen) continue
      seen = impact.id
      if (impact.kind === "heavy" || impact.kind === "break" || impact.kind === "parry") punch = Math.max(punch, 0.25 * impact.strength)
    }
    // Hold the lean while the blow is frozen, then let go.
    punch *= Math.exp(-(duel.freeze > 0 ? 1.5 : 6) * step)
    const eye = orbit(now.target, now.yaw, now.pitch, now.distance * (1 - 0.05 * punch))
    const sway = shake * shake * 0.09
    return {
      cut,
      camera: {
        eye: [eye[0] + tremor(seconds, 1) * sway, eye[1] + tremor(seconds, 2) * sway, eye[2]],
        target: [now.target[0] + tremor(seconds, 3) * sway * 0.6, now.target[1] + tremor(seconds, 4) * sway * 0.6, now.target[2]],
        roll: now.roll + tremor(seconds, 5) * sway * 0.35,
        fov: now.fov * (1 - 0.05 * punch)
      }
    }
  }
}
