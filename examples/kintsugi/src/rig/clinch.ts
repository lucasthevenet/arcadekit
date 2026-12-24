import { throwing } from "../fight/moves.ts"
import { pose, type Cue } from "./acts.ts"
import { clamp, mix3, smooth, type V3 } from "./math.ts"
import type { Pose } from "./skeleton.ts"

/** Where the hands hold the body of the opponent: a height over its feet, half a width, and how far in front of its middle. */
export interface Hold {
  readonly height: number
  readonly wide: number
  readonly deep: number
}

/** Put both hands on the opponent and keep them there until the slam, wherever the fight carries it. */
export function grip(p: Pose, { away, above }: Cue, k: number, hold: Hold): Pose {
  const on = smooth(-1, 2, k + 1) * (1 - smooth(throwing.hold - 1.5, throwing.hold + 0.5, k))
  if (on <= 0) return p
  // As the body tips over backwards its chest moves away and its waist comes into the hands.
  const tip = smooth(4, throwing.hold, k)
  const x = clamp(away, 0.3, 0.8) - hold.deep
  const at = (y: number, z: number): V3 => [x, above + hold.height + y - tip * 0.16, z]
  return pose(p, {
    handL: mix3(p.handL, at(0.06, -hold.wide), on), handR: mix3(p.handR, at(-0.06, hold.wide + 0.02), on),
    wristL: mix3(p.wristL, [0, -1.2, 0.9], on), wristR: mix3(p.wristR, [0, -1.2, 0.9], on),
    elbowL: mix3(p.elbowL, [-0.1, -0.8, -0.6], on), elbowR: mix3(p.elbowR, [-0.1, -0.8, 0.6], on)
  })
}
