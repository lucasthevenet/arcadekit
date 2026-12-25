import { smooth } from "../../road/road.ts"
import { dot, sub, unit, type Vec } from "../mesh.ts"
import { noise } from "../noise.ts"
import { boneIndex, rest, type Bone } from "./bones.ts"
import { Stuff } from "./clothes.ts"
import type { Skeleton } from "./pose.ts"
import { turned } from "./turn.ts"

/** The deepest fold that fits into the byte a vertex has for it, in metres. */
const deepest = 0.016

/** One number for each kind of crease that a piece of clothing has. */
export type Depths = readonly [number, number, number, number]

/** Rows of creases across a tube of cloth: sharp valleys between round ridges, 1 on a ridge and -1 in a valley. */
const pleat = (x: number) => 1 - 2 * Math.abs(Math.sin(x * Math.PI)) ** 0.7
const hill = (x: number, middle: number, half: number) => 1 - smooth(0.25, 1, Math.abs(x - middle) / half)

/**
 * The creases of one point of the clothes, as shares of `deepest`. The first are always there. The others show as far
 * as the joint beside them is bent: the waist and the armpits of the shirt, and the knee, the front of the hip and the
 * seat of the jeans.
 */
export function creases(stuff: Stuff, x: number, y: number, z: number): Depths {
  if (stuff === Stuff.shirt) {
    const out = Math.abs(x)
    const own = x < 0 ? 4.7 : 0
    const hang = noise(x * 13 + noise(x * 5, y * 4) * 1.3, y * 3.4 + 7, z > 0 ? 3.3 : 8.1)
    const sleeve = smooth(0.24, 0.33, out)
    const across = noise((out * 0.7 - y * 0.7) * 30, (out + y) * 7, z * 9 + own)
    const inner = smooth(0.845, 0.87, y)
    const still = (hang * 0.24 * (1 - sleeve) * smooth(1.44, 1.3, y) + across * 0.26 * sleeve) * inner
    const wander = noise(x * 6 + own, y * 7, z * 6)
    // Where the trunk folds, the belly bunches up and the back stays nearly smooth.
    const belly = pleat(y * 15 + out * 3.5 + wander * 0.9) * hill(y, 1.03, 0.17) * (z < 0.02 ? 0.8 : 0.22) * (1 - sleeve)
    // Creases run from the armpit over the chest, the blade and down the flank.
    const [px, py] = [out - 0.215, y - 1.3]
    const [angle, away] = [Math.atan2(py, px), Math.hypot(px, py)]
    const toward = smooth(2.2, 1.2, Math.abs(Math.abs(angle) - 2.7)) * (0.55 + 0.45 * wander)
    const pit = pleat(angle * 1.7 + wander * 1.4 + away * 6) * hill(away, 0.12, 0.09) * toward * 0.75
    return [still, belly, pit, 0]
  }
  if (stuff !== Stuff.jeans) return [0, 0, 0, 0]
  const side = x < 0 ? -1 : 1
  const along = smooth(0.925, 0.078, y)
  const u = x * side - (rest.thighR[0] + (rest.footR[0] - rest.thighR[0]) * along)
  const v = z - 0.005
  const round = Math.sqrt(u * u + v * v) || 1
  /** 1 at the back of the leg, -1 at its front, and 1 on its outer side. */
  const [back, outer] = [v / round, u / round]
  const own = side * 5.3
  const wander = noise(outer * 1.7 + own, y * 9, back * 1.7)

  const cuff = pleat(y * 27 + wander * 1.1 + back * 0.55 + outer * 0.25) * smooth(0.05, 0.075, y) * smooth(0.25, 0.09, y)
  const long = noise(outer * 2.6 + y * 3.1 + own, y * 4.6, back * 2.6)
  const still = cuff * 0.42 * (0.75 + 0.5 * noise(y * 14, outer * 2 + own)) + long * 0.24 * smooth(0.98, 0.9, y)

  const knee = y - 0.505
  const behind = smooth(-0.35, 0.6, back)
  // The rows behind a knee run up towards its sides.
  const rows = pleat(knee * 25 - (1 - back) * 0.75 * Math.sign(knee || 1) + wander * 0.8 + 0.5)
  const bent = rows * behind * hill(knee, 0, 0.17) * 0.95 - smooth(0.2, 0.9, -back) * hill(knee, 0.045, 0.09) * 0.22

  const lap = y - 0.9 - u * 0.55
  const front = pleat(lap * 21 + wander * 0.7) * smooth(0.45, -0.35, back) * hill(lap, -0.02, 0.15) * 0.85

  // Cloth that a bent hip pulls tight runs in low lines from the seam between the legs out over the seat.
  const angle = Math.atan2(y - 0.8, u + 0.12)
  const seat = pleat(angle * 5.2 + wander * 0.8) * smooth(-0.1, 0.6, back) * hill(y, 0.82, 0.16) * 0.34
  return [still, bent, front, seat]
}

/** How deep each kind of crease is for a pose, in metres: the shirt, the left leg, the right leg. */
export function depths({ turns }: Skeleton): readonly Depths[] {
  const turn = (bone: Bone) => turns[boneIndex[bone]]!
  const between = (a: Vec, b: Vec) => Math.acos(Math.max(-1, Math.min(1, dot(a, b))))
  const folded = between(turned(turn("pelvis"), [0, 1, 0]), turned(turn("chest"), [0, 1, 0]))
  const legs = (["L", "R"] as const).map((side): Depths => {
    const thigh = turned(turn(`thigh${side}`), unit(sub(rest[`shin${side}`], rest[`thigh${side}`])))
    const shin = turned(turn(`shin${side}`), unit(sub(rest[`foot${side}`], rest[`shin${side}`])))
    const [knee, hip] = [between(thigh, shin), between(turned(turn("pelvis"), [0, -1, 0]), thigh)]
    return [deepest, deepest * smooth(0.1, 1.5, knee), deepest * smooth(0.15, 1.4, hip), deepest * smooth(0.3, 1.5, hip)]
  })
  return [[deepest, deepest * smooth(0.05, 0.9, folded), deepest * 0.6, 0], ...legs]
}
