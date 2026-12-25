import { phaseTicks, type Fighter } from "../fight/model.ts"
import { isMove, moves } from "../fight/moves.ts"
import { clamp, mix, smooth, type V3 } from "../rig/math.ts"
import { duelClock, type Moment } from "../rig/moment.ts"

/** Where the camera wants to be: around a point, at an angle, some way off. */
export interface Goal {
  readonly target: V3
  /** Radians around the point. 0 looks along the lake, positive walks to the right. */
  readonly yaw: number
  /** Radians above the horizon. */
  readonly pitch: number
  readonly distance: number
  readonly fov: number
  readonly roll: number
  /** How eagerly the camera gets there, per second. */
  readonly pace: number
  /** The camera jumps when this changes, and glides while it stays. */
  readonly take: string
}

const lens = 0.62
const tangent = Math.tan(lens / 2)
type Spot = Moment["at"][number]

/** How far off the camera has to be to see both, with a metre beside each. */
const roomFor = ({ at: [a, b], aspect = 16 / 9 }: Moment) => (Math.abs(a.x - b.x) / 2 + 1) / (tangent * aspect)

/** The shot the fight is played in: side on, a little below the eyes, wide enough for both. */
function versus(moment: Moment): Goal {
  const { at: [a, b] } = moment
  const seconds = duelClock(moment)
  const middle = (a.x + b.x) / 2
  const lift = Math.max(a.y, b.y)
  const distance = Math.max(4.2 + lift * 0.55, roomFor(moment))
  return {
    target: [middle * 0.94, 1.1 + lift * 0.22, 0],
    // Walking along the lake lets the torii and the sun slide behind the fighters.
    yaw: -middle * 0.035 + Math.sin(seconds * 0.21) * 0.018,
    pitch: -0.035 + Math.sin(seconds * 0.17 + 1) * 0.008,
    distance, fov: lens, roll: 0, pace: 6, take: "versus"
  }
}

/**
 * The fight behind a menu. The name of the game fills the upper left and the menu is below it, so the fight is further
 * off, to the right, and so low that a head stays under the name even in the highest jump.
 */
function backstage(moment: Moment): Goal {
  const { at: [a, b], aspect = 16 / 9 } = moment
  const seconds = duelClock(moment)
  const distance = Math.max(7.4, roomFor(moment) + 0.7)
  // A narrow picture has no room beside the menu.
  const aside = Math.max(0, aspect - 0.7) * 0.185 * distance
  return {
    target: [(a.x + b.x) * 0.47 - aside, distance * 0.24 + Math.max(a.y, b.y) * 0.4, 0],
    yaw: 0.2 + Math.sin(seconds * 0.09) * 0.16, pitch: -0.055, distance, fov: lens, roll: 0, pace: 7, take: "backstage"
  }
}

function entrance(moment: Moment): Goal {
  const { duel, at: [a, b], alpha } = moment
  const t = duel.phaseTick + alpha
  const first = phaseTicks.enter * 0.4
  const second = phaseTicks.enter * 0.78
  if (t < first) {
    // Feet in the water, looking up at the first fighter against the sky.
    const k = t / first
    return { target: [a.x + 0.1, mix(0.55, 1.05, k), 0], yaw: mix(0.75, 0.45, k), pitch: -0.1, distance: mix(2.0, 2.5, k), fov: 0.72, roll: -0.03, pace: 9, take: "enter-a" }
  }
  if (t < second) {
    const k = (t - first) / (second - first)
    return { target: [b.x - 0.1, mix(0.7, 1.2, k), 0], yaw: mix(-0.8, -0.5, k), pitch: -0.11, distance: mix(2.1, 2.7, k), fov: 0.72, roll: 0.03, pace: 9, take: "enter-b" }
  }
  const k = smooth(second, phaseTicks.enter, t)
  const wide = versus(moment)
  return { ...wide, pitch: mix(0.16, wide.pitch, k), distance: mix(wide.distance + 3, wide.distance, k), yaw: mix(-0.28, wide.yaw, k), pace: 9, take: "versus" }
}

/** The knockout: hang on the blow, walk around the body as it falls apart, then look up at the winner. */
function broken(moment: Moment): Goal {
  const { duel, at, alpha, aspect = 16 / 9 } = moment
  const t = duel.phaseTick + alpha
  const last = phaseTicks.broken
  const fallen = duel.winner === -1 ? 0 : 1 - duel.winner
  const spot = at[fallen]!
  const side = duel.fighters[fallen]!.facing
  if (t < last * 0.62 || duel.winner === -1) {
    const k = smooth(0, last * 0.6, t)
    return {
      target: [spot.x + side * 0.3 * (1 - k), mix(1.05, 0.45, k) + spot.y * 0.6, 0], yaw: side * mix(0.12, 0.85, k), pitch: mix(-0.03, 0.12, k),
      distance: mix(2.9, 2.6, k) * Math.max(1, 1.5 / aspect), fov: 0.66, roll: side * mix(0.05, 0, k), pace: 7, take: "broken"
    }
  }
  return portrait(at[duel.winner]!, duel.fighters[duel.winner]!, (t - last * 0.62) / 60, "winner")
}

/** Low, close and slowly circling, for whoever is left standing. */
function portrait(spot: Spot, fighter: Fighter, seconds: number, take: string, aside = 0): Goal {
  const tall = fighter.look === 0 ? 1.1 : 1.2
  return {
    target: [spot.x - aside, tall + spot.y, 0], yaw: fighter.facing * (0.62 - Math.min(0.5, seconds * 0.05)), pitch: -0.12,
    distance: Math.max(2.5, 3 - seconds * 0.12), fov: 0.6, roll: 0, pace: 5, take
  }
}

/** The pieces rise out of the lake and find each other. */
function whole(moment: Moment): Goal {
  const { duel, at, alpha } = moment
  const t = duel.phaseTick + alpha
  const loser = duel.winner === 0 ? 1 : 0
  const spot = at[loser]
  const k = smooth(0, phaseTicks.whole * 0.75, t)
  if (t > phaseTicks.whole * 0.8) return { ...versus(moment), pace: 5 }
  const side = duel.fighters[loser].facing
  return { target: [spot.x, mix(0.35, 1.1, k), 0], yaw: side * mix(-0.7, 0.4, k), pitch: mix(0.22, -0.06, k), distance: mix(2.4, 3.0, k), fov: 0.66, roll: 0, pace: 8, take: "whole" }
}

/** An Art opens on the mask of whoever performs it, then steps back to show it land. */
function art(moment: Moment, seat: 0 | 1): Goal {
  const fighter = moment.duel.fighters[seat]
  const spot = moment.at[seat]
  const move = moves[fighter.look].art
  const t = fighter.frame + moment.alpha
  const { facing } = fighter
  if (t < move.startup * 0.9) {
    return { target: [spot.x + facing * 0.12, fighter.look === 0 ? 1.55 : 1.66, 0], yaw: facing * 0.6, pitch: -0.06, distance: 1.5 - t * 0.012, fov: 0.55, roll: facing * -0.06, pace: 12, take: "art-" + fighter.turn }
  }
  const wide = versus(moment)
  const k = smooth(move.startup, move.startup + move.active, t)
  return { ...wide, target: [wide.target[0], 1.08, 0], yaw: facing * mix(0.5, 0.15, k), pitch: -0.07, distance: Math.max(3.3, wide.distance * 0.84), roll: facing * 0.03, pace: 7, take: "strike-" + fighter.turn }
}

/** Angles for the slow repeats of the last blow. The result is written on the left, so they look past it. */
const angles = [
  { yaw: -0.55, pitch: -0.05, distance: 3.1, roll: -0.04 },
  { yaw: 1.05, pitch: 0.02, distance: 3.0, roll: 0 },
  { yaw: 0.15, pitch: 0.42, distance: 3.6, roll: 0.05 },
  { yaw: -0.85, pitch: -0.06, distance: 3.2, roll: 0.03 }
] as const
function again({ duel, at: [a, b], seconds, aspect = 16 / 9 }: Moment, take: number): Goal {
  const angle = angles[take % angles.length]!
  const fallen = duel.winner === -1 ? undefined : duel.winner === 0 ? b : a
  const focus = duel.phase === "broken" && fallen ? fallen.x : (a.x + b.x) / 2
  const aside = Math.min(0.9, aspect * 0.4)
  return {
    target: [focus - aside * Math.cos(angle.yaw), 1.0, aside * Math.sin(angle.yaw)], yaw: angle.yaw + seconds * 0.05, pitch: angle.pitch,
    distance: angle.distance, fov: 0.66, roll: angle.roll, pace: 3, take: "again-" + take
  }
}

/** Decide what to film. */
export function staging(moment: Moment): Goal {
  const { duel, screen = "duel", at, take } = moment
  if (take !== undefined) return again(moment, take)
  if (screen === "title" || screen === "setup") return backstage(moment)
  switch (duel.phase) {
    case "enter":
      return entrance(moment)
    case "ready":
      return versus(moment)
    case "fight": {
      for (const seat of [0, 1] as const) {
        const { action, frame, look } = duel.fighters[seat]
        if (isMove(action) && action === "art" && frame < moves[look].art.startup + moves[look].art.active) return art(moment, seat)
      }
      return versus(moment)
    }
    case "broken":
      return broken(moment)
    case "whole":
      return whole(moment)
    case "over": {
      if (duel.winner === -1) return versus(moment)
      // The result is written on the left, so the winner stands to the right of it.
      const aside = screen === "results" ? clamp((moment.aspect ?? 16 / 9) * 0.42, 0, 0.95) : 0
      return portrait(at[duel.winner], duel.fighters[duel.winner], duel.phaseTick / 60, "over", aside)
    }
    default:
      return duel.phase satisfies never
  }
}
