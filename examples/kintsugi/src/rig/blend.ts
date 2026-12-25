import { clamp } from "./math.ts"
import { channels, type Channel, type Pose } from "./skeleton.ts"

const angles: ReadonlySet<Channel> = new Set<Channel>([
  "whirl", "hipTurn", "spine", "head", "wristL", "wristR", "soleL", "soleR"
])
/** The channel of the other side of the body. */
const twin: Partial<Record<Channel, Channel>> = {
  handL: "handR", handR: "handL", elbowL: "elbowR", elbowR: "elbowL", wristL: "wristR", wristR: "wristL",
  footL: "footR", footR: "footL", kneeL: "kneeR", kneeR: "kneeL", soleL: "soleR", soleR: "soleL"
}
type Triple = [number, number, number]
type Track = Record<Channel, Triple>
const track = () => Object.fromEntries(channels.map(c => [c, [0, 0, 0]])) as unknown as Track
const copy = (pose: Pose): Track => Object.fromEntries(channels.map(c => [c, [...pose[c]]])) as unknown as Track
const axes = [0, 1, 2] as const

/** The short way round. */
const near = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))

/** The same body, described by a fighter who has turned to face the other way: left and right change places. */
function turnedAround(shown: Track): Track {
  const out = track()
  for (const c of channels) {
    const v = shown[twin[c] ?? c]
    switch (c) {
      case "whirl": out[c] = [-v[0], -v[1], 0]; break
      case "spine": out[c] = [v[0], -v[1], -v[2]]; break
      case "hipTurn": case "head": case "soleL": case "soleR": out[c] = [v[0], Math.PI - v[1], v[2]]; break
      case "wristL": case "wristR": out[c] = [...v]; break
      case "pivot": case "hips": case "handL": case "handR": case "elbowL": case "elbowR": case "footL": case "footR":
      case "kneeL": case "kneeR": out[c] = [-v[0], v[1], v[2]]; break
      default: c satisfies never
    }
  }
  return out
}

/**
 * Carries the body from one action into the next. What is left of the old pose becomes an offset with a speed of its
 * own, which a critically damped spring brings to nothing, so a new action starts at once and still has momentum.
 */
export function createBlend() {
  let shown: Track | undefined
  let speed = track()
  let left = track()
  let rate = track()
  /** How far each foot has to go, to know when it is half way and highest. */
  const stride = { footL: 0, footR: 0 }
  return {
    forget() {
      shown = undefined
      left = track()
      rate = track()
    },
    /** The fighter faces the other way from now on. Call `leave` after it. */
    turnAround() {
      if (!shown) return
      shown = turnedAround(shown)
      speed = track()
    },
    /** A new action begins with this pose. */
    leave(next: Pose) {
      if (!shown) return
      for (const c of channels) {
        for (const i of axes) {
          const away = shown[c][i] - next[c][i]
          left[c][i] = angles.has(c) ? near(away) : away
          rate[c][i] = speed[c][i]
        }
      }
      for (const c of ["footL", "footR"] as const) stride[c] = Math.hypot(left[c][0], left[c][2])
    },
    /** The pose to show. `half` is the time in seconds in which half of the way is gone. */
    settle(goal: Pose, seconds: number, half: number): Pose {
      const pull = 1.678 / half
      const fade = Math.exp(-pull * seconds)
      const out = copy(goal)
      for (const c of channels) {
        for (const i of axes) {
          const push = (rate[c][i] + pull * left[c][i]) * seconds
          const next = (left[c][i] + push) * fade
          rate[c][i] = (rate[c][i] - pull * push) * fade
          left[c][i] = Math.abs(next) < 1e-5 ? 0 : next
          out[c][i] += left[c][i]
        }
      }
      for (const c of ["footL", "footR"] as const) {
        // A foot that changes its place on the ground takes a step.
        if (stride[c] < 0.05 || goal[c][1] > 0.05) continue
        const way = clamp(Math.hypot(left[c][0], left[c][2]) / stride[c])
        out[c][1] += Math.min(0.13, stride[c] * 0.4) * 4 * way * (1 - way)
      }
      if (seconds > 1e-4) {
        for (const c of channels) {
          const fastest = angles.has(c) ? 14 : 5
          for (const i of axes) {
            const way = shown ? out[c][i] - shown[c][i] : 0
            speed[c][i] = clamp((angles.has(c) ? near(way) : way) / seconds, -fastest, fastest)
          }
        }
      }
      shown = out
      return { ...out, openL: goal.openL, openR: goal.openR }
    }
  }
}
