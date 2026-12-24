import type { V3 } from "./math.ts"

/** The pieces a fighter is built from, in the order the shaders number them. */
export const kinds = [
  "pelvis", "belly", "chest", "neck", "head", "crest", "shoulder", "upperArm", "forearm", "fist", "palm", "thigh",
  "shin", "foot", "skirtFront", "skirtSide"
] as const
export type Kind = (typeof kinds)[number]

export interface PartSpec {
  readonly name: string
  readonly kind: Kind
  /** -1 for a right-side piece, which is the mirror image of the left one. */
  readonly side: 1 | -1
}
const both = (kind: Kind): PartSpec[] => [
  { name: kind + "L", kind, side: 1 },
  { name: kind + "R", kind, side: -1 }
]
/** 24 moving pieces. A hand shows its fist or its palm, and each of those has a brick of its own. */
export const parts: readonly PartSpec[] = [
  { name: "pelvis", kind: "pelvis", side: 1 },
  { name: "belly", kind: "belly", side: 1 },
  { name: "chest", kind: "chest", side: 1 },
  { name: "neck", kind: "neck", side: 1 },
  { name: "head", kind: "head", side: 1 },
  { name: "crest", kind: "crest", side: 1 },
  ...both("shoulder"),
  ...both("upperArm"),
  ...both("forearm"),
  ...both("fist"),
  ...both("thigh"),
  ...both("shin"),
  ...both("foot"),
  { name: "skirtF", kind: "skirtFront", side: 1 },
  { name: "skirtB", kind: "skirtFront", side: 1 },
  ...both("skirtSide")
]
export const partCount = parts.length
export const partIndex = Object.fromEntries(parts.map((part, i) => [part.name, i])) as Readonly<Record<string, number>>
/** Bricks per fighter: one for each piece, then the two open palms. */
export const slotsPerFighter = partCount + 2
export const palmSlot = { L: partCount, R: partCount + 1 } as const

/** The box a piece is baked in. Keep a margin of about a centimetre around the sculpture. */
export interface Box {
  readonly centre: V3
  readonly half: V3
}
export type Boxes = Readonly<Record<Kind, Box>>
/** Centre and half extents, both in the piece. */
export const box = (cx: number, cy: number, cz: number, hx: number, hy: number, hz: number): Box => ({
  centre: [cx, cy, cz],
  half: [hx, hy, hz]
})
