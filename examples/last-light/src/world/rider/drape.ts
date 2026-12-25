import { cross, dot, type Vec } from "../mesh.ts"
import { boneIndex, type Bone, type Side } from "./bones.ts"
import type { Outfit } from "./outfit.ts"
import { limbRest, sides } from "./pose.ts"
import { after, turned, undo, type Turn } from "./turn.ts"

/** The parts of the body that shape the cloth around them, in the order of `ZONES` in tools/rider/make.py. */
const zones = ["trunk", "legL", "legR", "armL", "armR"] as const
type Zone = (typeof zones)[number]
/** The shader keeps room for this many poses, in groups of four. */
export const most = 12

/** A turn as three numbers: the axis, as long as half the angle's sine. */
const bent = ([x, y, z, w]: Turn): Vec => (w < 0 ? [-x, -y, -z] : [x, y, z])
const times = (v: Vec, k: number): Vec => [v[0] * k, v[1] * k, v[2] * k]

/**
 * What each part of a pose looks like to the cloth around it, as lists of numbers near 1. Two poses are alike when
 * their lists lie close together.
 */
function signs(turns: readonly Turn[]): Record<Zone, readonly number[]> {
  const turn = (bone: Bone) => turns[boneIndex[bone]]!
  const [toPelvis, toChest] = [undo(turn("pelvis")), undo(turn("chest"))]
  const spine = times(bent(after(toPelvis, turn("chest"))), 2)
  const limb = (side: Side, first: "upper" | "thigh", second: "fore" | "shin", to: Turn) => {
    const at = limbRest[side]
    const along = turned(turn(`${first}${side}`), at[first].along)
    const beyond = turned(turn(`${second}${side}`), at[second].along)
    const around = turned(turn(`${first}${side}`), cross(at[first].along, at[first].fold))
    return { way: turned(to, along), fold: Math.atan2(dot(cross(along, beyond), around), dot(along, beyond)) }
  }
  const [legL, legR] = sides.map(side => limb(side, "thigh", "shin", toPelvis)) as [Limb, Limb]
  const [armL, armR] = sides.map(side => limb(side, "upper", "fore", toChest)) as [Limb, Limb]
  const up = turned(toChest, [0, 1, 0])
  return {
    trunk: [
      ...spine, ...times(legL.way, 0.6), ...times(legR.way, 0.6), ...times(armL.way, 0.35), ...times(armR.way, 0.35),
      ...times(up, 0.3)
    ],
    legL: [...legL.way, legL.fold * 0.7],
    legR: [...legR.way, legR.fold * 0.7],
    armL: [...armL.way, armL.fold * 0.2, ...times(up, 0.2)],
    armR: [...armR.way, armR.fold * 0.2, ...times(up, 0.2)]
  }
}
interface Limb {
  readonly way: Vec
  readonly fold: number
}

/** How fast folds follow a joint, in shares of the way a second. */
const pace = 11

/**
 * The cloth was hung on the body in a handful of poses. This tells how much of each one is in the pose of now, for each
 * part of the body on its own, so that any pose has folds that belong to it: also one that nobody drew, as in a fall.
 */
export function draper({ poses }: Outfit) {
  if (poses.length > most) throw new Error(`The riders bring ${poses.length} poses, and there is room for ${most}`)
  const known = poses.map(pose => signs(pose.turns))
  const shares = new Float32Array(zones.length * most)

  /** Shares in rows of `most`, one row for each part. They stay valid until the next call. */
  function step(turns: readonly Turn[], dt: number, cut: boolean) {
    const now = signs(turns)
    const follow = cut ? 1 : 1 - Math.exp(-pace * dt)
    zones.forEach((zone, z) => {
      const weights = known.map(pose => {
        const square = pose[zone].reduce((sum, n, i) => sum + (n - now[zone][i]!) ** 2, 0)
        return 1 / (square + 0.012) ** 2
      })
      const total = weights.reduce((sum, w) => sum + w, 0)
      // A pose that hardly counts only blurs the folds of the others.
      const cleared = weights.map(w => Math.max(0, w / total - 0.03))
      const left = cleared.reduce((sum, w) => sum + w, 0)
      cleared.forEach((w, k) => {
        const at = z * most + k
        shares[at] = shares[at]! + (w / left - shares[at]!) * follow
      })
    })
    return shares
  }
  return { step }
}
export type Draper = ReturnType<typeof draper>
