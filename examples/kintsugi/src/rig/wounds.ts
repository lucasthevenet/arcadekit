import type { Fighter, Wound as Cracked, Zone } from "../fight/model.ts"
import type { Wound } from "../render/shot.ts"
import { clamp, smooth, type V3 } from "./math.ts"
import { partIndex, parts, type Boxes } from "./parts.ts"

/** The pieces a blow can crack. A piece that is named twice is hit twice as often. */
const targets: Readonly<Record<Zone, readonly string[]>> = {
  head: ["head", "chest", "shoulderR", "head", "shoulderL"],
  body: ["chest", "belly", "upperArmR", "chest", "shoulderR", "forearmR", "belly", "forearmL", "pelvis"],
  legs: ["thighR", "shinL", "thighL", "shinR", "thighR", "pelvis"]
}
const radii = { 1: 0.075, 2: 0.115, 3: 0.16 } as const
const golden = 0.6180339887
const cooling = 90
const pouring = 48
const holesPerPiece = 8

/** Three numbers in 0..1 for an id. Neighbours are far apart, so blows in a row crack different places. */
const spread = (id: number): V3 => [(id * golden) % 1, (id * golden * golden * 3) % 1, (id * 0.7548776662) % 1]

/** Where a crack sits: on the front of the piece, on the side that can be seen. */
function place({ id, zone, size }: Cracked, boxes: Boxes) {
  const [a, b, c] = spread(id + 1)
  const names = targets[zone]
  const name = names[Math.floor(a * names.length)]!
  const part = partIndex[name]!
  const { kind, side } = parts[part]!
  const { centre, half } = boxes[kind]
  // Fighters show the camera their right side. Pieces of that side are mirrored, so their outside is +x.
  const around = (0.15 + 0.95 * b) * (side === -1 ? 1 : -1)
  const high = (c - 0.5) * 1.1
  const flat = Math.sqrt(1 - high * high) * 0.92
  const at: V3 = [
    centre[0] + half[0] * Math.sin(around) * flat, centre[1] + half[1] * high,
    centre[2] + half[2] * Math.cos(around) * flat
  ]
  const room = Math.min(half[0], half[1], half[2])
  // The wall breaks where the piece is thick enough to keep its shape.
  const hole = size === 3 ? clamp(room * (0.38 + 0.12 * b), 0.03, 0.06) : 0
  return { part, at, radius: Math.min(radii[size], room * 1.9), hole }
}

/** Cracks glow when they are struck and cool down. Gold runs into them when they are mended. */
export function cracks(fighter: Fighter, boxes: Boxes, tick: number): Wound[] {
  const holes = new Map<number, number>()
  return fighter.wounds.map(wound => {
    const spot = place(wound, boxes)
    const filled = holes.get(spot.part) ?? 0
    if (spot.hole > 0) holes.set(spot.part, filled + 1)
    const age = tick - wound.at
    const mended = wound.mended < 0 ? 0 : smooth(0, pouring, tick - wound.mended)
    const setting = 1 - smooth(pouring, pouring * 2, tick - wound.mended)
    const heat = (1 - smooth(0, cooling, age)) * (1 - mended) + 0.7 * mended * setting
    return { ...spot, hole: filled < holesPerPiece ? spot.hole : 0, gold: mended, heat }
  })
}
