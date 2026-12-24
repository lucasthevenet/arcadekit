import type { DuelState } from "../fight/model.ts"

/** Seconds that hold one strike each. */
export const strike = 6.5
/** The round that is fought in the storm, and every one after it. */
export const stormy = 3

const hash = (n: number) => {
  let x = (n * 0.1031) % 1
  x *= x + 33.33
  return (2 * x * x) % 1
}
/** Strikes are at least 3.5 seconds apart, so the replay of the last blow never repeats two of them in a row. */
const began = (slot: number) => slot * strike + 0.4 + hash(slot + 11) * (strike - 3.5)

/** The clock of the storm runs on the ticks of the duel, so a pause stops it and everybody hears the thunder of the lightning they saw. */
export const stormClock = (duel: DuelState, alpha = 0) => (duel.tick + alpha) / 60

/** 0..1. One stroke that dies away. It never flickers: a strike has to stay a single flash for whoever cannot stand more. */
export const glare = (since: number) =>
  since < 0 || since > 1.2 ? 0 : 0.35 * Math.exp(-since * 26) + 0.65 * Math.exp(-since * 5.5)

/** How bright the lightning is, 0..1, on the clock of the storm. */
export function lightningAt(seconds: number) {
  const slot = Math.floor(seconds / strike)
  return glare(seconds - began(slot)) * (0.6 + 0.4 * hash(slot + 23))
}
/** Does lightning strike between these two moments? */
export function strikes(from: number, to: number) {
  for (let slot = Math.floor(from / strike); slot * strike <= to; slot++) {
    const at = began(slot)
    if (at >= from && at <= to) return true
  }
  return false
}

/** The power of the lightning that struck on the way from one tick to the next, or 0. The game plays its thunder. */
export function thunderBetween(before: number, now: DuelState): number {
  if (now.round < stormy || !strikes(before / 60 + 1e-6, stormClock(now))) return 0
  return lightningAt(stormClock(now))
}
/** The number of the bolt that strikes in these seconds. Each one has a shape of its own. */
export const boltAt = (seconds: number) => Math.floor(seconds / strike)
/** The angle around the horizon at which `air.wgsl` draws the bolt. */
export function boltAngle(bolt: number) {
  const h = hash(bolt + 0.5)
  return h > 0.5 ? 0.18 - h * 0.6 : 0.12 + h * 0.52
}
