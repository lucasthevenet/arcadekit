import type { Fighter } from "../fight/model.ts"
import { isMove, moves, type Limb } from "../fight/moves.ts"
import { clamp, smooth, sub, type Frame, type V3 } from "./math.ts"
import { solve, type Build, type Pose } from "./skeleton.ts"
import { shift } from "./acts.ts"

/** The limb behind each blow of an Art, in the order of the choreography. */
const arts: readonly [readonly Limb[], readonly Limb[]] = [
  ["both", "handR", "footL", "footR", "footR", "handR", "footR"],
  ["handR", "handL", "both"]
]

/** The limb that leads the attack at this moment, or undefined when there is none. */
export function striking({ look, action }: Fighter, t: number): Limb | undefined {
  if (!isMove(action)) return
  const move = moves[look][action]
  if (action !== "art") return move.limb
  const blows = arts[look]
  return blows[clamp(Math.round((t - move.startup) / move.repeat!.every), 0, blows.length - 1)]
}

/** Half the thickness of the body that is struck. */
const chest = [0.13, 0.2] as const

/** Blows land on the surface of the opponent and not inside it: a limb that would reach further is held back. */
export function held(
  build: Build, pose: Pose, limb: Limb, fighter: Fighter, other: Fighter, away: number, t: number, floor: number,
  tip: (frames: readonly Frame[], limb: Limb, pose: Pose) => V3
): Pose {
  if (!isMove(fighter.action) || fighter.action === "grab" || away <= 0) return pose
  const { startup, active } = moves[fighter.look][fighter.action]
  const near = smooth(startup - 3, startup - 0.5, t) * (1 - smooth(startup + active + 1, startup + active + 9, t))
  if (near <= 0 || other.action === "down" || other.action === "broken") return pose
  const deep = tip(solve(build, pose, floor), limb, pose)[0] - (away - chest[other.look])
  const back = clamp(deep, 0, 0.32) * near
  if (back <= 0) return pose
  const less = (v: V3): V3 => sub(v, [back, 0, 0])
  switch (limb) {
    case "handL": return { ...pose, handL: less(pose.handL) }
    case "handR": return { ...pose, handR: less(pose.handR) }
    case "both": return { ...pose, handL: less(pose.handL), handR: less(pose.handR) }
    case "footL": return { ...pose, footL: less(pose.footL) }
    case "footR": return { ...pose, footR: less(pose.footR) }
    case "head": return shift(pose, -back, 0)
    default: return limb satisfies never
  }
}
