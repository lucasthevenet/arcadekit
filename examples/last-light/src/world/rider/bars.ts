import { add, sub, type Vec } from "../mesh.ts"
import { boneIndex, deckHeight, rest, type Bone } from "./bones.ts"
import type { Skeleton } from "./pose.ts"
import type { Capsule } from "./solids.ts"
import { turned } from "./turn.ts"

/**
 * Sixteen round bars stand in for a rider wherever an exact body would cost too much. Each has two ends, a point on a
 * bone each, and a radius.
 */
const list: readonly (readonly [bone: Bone, from: Vec, bone: Bone, to: Vec, radius: number])[] = [
  ["pelvis", [0, 0.965, 0.01], "waist", [0, 1.11, 0.005], 0.135],
  ["ribs", [0, 1.2, 0], "chest", [0, 1.39, 0], 0.14],
  ["head", [0, 1.68, -0.055], "head", [0, 1.71, -0.05], 0.12],
  ...(["L", "R"] as const).flatMap(side => [
    [`upper${side}`, rest[`upper${side}`], `fore${side}`, rest[`fore${side}`], 0.05] as const,
    [`fore${side}`, rest[`fore${side}`], `hand${side}`, rest[`hand${side}`], 0.036] as const,
    [`thigh${side}`, rest[`thigh${side}`], `shin${side}`, rest[`shin${side}`], 0.08] as const,
    [`shin${side}`, rest[`shin${side}`], `foot${side}`, rest[`foot${side}`], 0.066] as const,
    [
      `foot${side}`, [rest[`foot${side}`][0], 0.036, 0.045],
      `toes${side}`, [rest[`toes${side}`][0], 0.034, -0.175],
      0.036
    ] as const
  ]),
  ["deck", [-0.06, deckHeight - 0.02, -0.42], "deck", [-0.06, deckHeight - 0.02, 0.42], 0.05],
  ["deck", [0.06, deckHeight - 0.02, -0.42], "deck", [0.06, deckHeight - 0.02, 0.42], 0.05],
  ["nose", [-0.12, 0.036, -0.335], "nose", [0.12, 0.036, -0.335], 0.03]
]

export function bars({ turns, places }: Skeleton, out: Float32Array, first: number) {
  const carried = (bone: Bone, p: Vec): Vec =>
    add(places[boneIndex[bone]]!, turned(turns[boneIndex[bone]]!, sub(p, rest[bone])))
  list.forEach(([a, from, b, to, radius], i) => {
    out.set([...carried(a, from), radius, ...carried(b, to), 0], (first + i) * 8)
  })
}

/**
 * The bars of a rider as the other one runs into them, `ahead` of where they were measured. Their numbers lie below
 * those of all that stands anywhere.
 */
export const limbs = (bars: Float32Array, first: number, ahead: Vec = [0, 0, 0]): readonly Capsule[] =>
  list.map((_, i) => {
    const [x, y, z, radius, a, b, c] = bars.subarray((first + i) * 8) as unknown as readonly [...Vec, number, ...Vec]
    const [from, to] = [add([x, y, z], ahead), add([a, b, c], ahead)]
    return { kind: "capsule", id: -2e6 - first - i, grip: 0.4, soft: true, from, to, radius }
  })
