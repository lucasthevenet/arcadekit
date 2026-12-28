import { length, padHalfWidth, pads } from "./course.ts"
import type { Craft } from "./craft.ts"

export const cruiseSpeed = 110
export const boostSpeed = 155
export const burst = { charge: 0, boost: 90 }
const rechargeTicks = 8 * 60

export interface Battery {
  readonly charge: number
  readonly boost: number
}

// Resolve a pad once, on the path corrected by hull contact. Rivals run on
// the same charge, recharge and pad rules as the player.
export function battery(before: number, next: Craft & Battery, powered = true) {
  const lap = Math.floor(before / length) * length
  const crossed = pads.some(
    ({ distance, x }) =>
      before < lap + distance && next.distance >= lap + distance && Math.abs(next.x - x) <= padHalfWidth
  )
  // Count in whole ticks so a full charge is reachable on the exact boundary.
  const energy = Math.round(next.charge * rechargeTicks) + (next.boost ? 0 : 1) + (crossed ? rechargeTicks / 4 : 0)
  return {
    charge: Math.min(1, energy / rechargeTicks),
    boost: Math.max(crossed && powered ? 42 : 0, next.boost - 1)
  }
}
