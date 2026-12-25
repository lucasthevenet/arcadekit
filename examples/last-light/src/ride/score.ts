import { clamp, smooth } from "../road/road.ts"
import type { RideState } from "./contract.ts"

/** Ticks in which the next close pass or cleared event counts more. */
export const link = 330
/** A pass with less room than this between the bodies is a close one, in metres. */
export const close = 1.35
export const bonus = { overtaking: 300, winning: 500, rocks: 250, works: 200 }

type Run = RideState["run"]

/** Sliding pays by the metre: nothing at a crawl or on a straight, and most in a tight bend taken fast. */
export function slidden(run: Run, slide: number, held: boolean, metres: number, v: number, need: number) {
  if (slide <= 0.5) return { run: { ...run, since: run.since + 1 }, earned: 0 }
  const earned = 14 * metres * smooth(12, 27, v) * smooth(2.5, 8, Math.abs(need))
  // A slide that only faded from the last one is still the same slide.
  const fresh = run.since > 0 && held
  const [from, points] = fresh ? [0, 0] : [run.metres, run.points]
  return { run: { metres: from + metres, points: points + earned, since: 0 }, earned }
}

/** The closer and the faster, the more. */
export const passed = (room: number, v: number) =>
  Math.round((clamp(close - room, 0, close) * 380 * clamp(v / 25, 0.3, 1.25)) / 10) * 10

/** One more in the row, up to three times the points. */
export const chained = ({ chain, linked }: Pick<RideState, "chain" | "linked">) =>
  linked > 0 ? Math.min(3, chain + 1) : 1

export function early(par: number, time: number) {
  const saved = Math.max(0, par - time)
  return Math.round((12 * saved * saved + 40 * saved) / 10) * 10
}
