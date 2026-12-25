import { add, sub, type Vec } from "../mesh.ts"
import { boneIndex, deckHeight, rest, type Bone } from "./bones.ts"
import type { Skeleton } from "./pose.ts"
import { turned } from "./turn.ts"

/**
 * Sixteen round bars stand in for a rider wherever an exact body would cost too much. Each has two ends, a point on a
 * bone each, and a radius.
 */
const list: readonly (readonly [bone: Bone, from: Vec, bone: Bone, to: Vec, radius: number])[] = [
  ["pelvis", [0, 0.93, 0.02], "waist", [0, 1.08, 0.01], 0.14],
  ["ribs", [0, 1.17, 0.01], "chest", [0, 1.36, 0.01], 0.145],
  ["head", [0, 1.62, 0], "head", [0, 1.68, 0], 0.125],
  ...(["L", "R"] as const).flatMap(side => [
    [`upper${side}`, rest[`upper${side}`], `fore${side}`, rest[`fore${side}`], 0.05] as const,
    [`fore${side}`, rest[`fore${side}`], `hand${side}`, rest[`hand${side}`], 0.036] as const,
    [`thigh${side}`, rest[`thigh${side}`], `shin${side}`, rest[`shin${side}`], 0.078] as const,
    [`shin${side}`, rest[`shin${side}`], `foot${side}`, rest[`foot${side}`], 0.058] as const,
    [
      `foot${side}`, [rest[`foot${side}`][0], 0.035, 0.05],
      `toes${side}`, [rest[`toes${side}`][0], 0.03, -0.15],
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
