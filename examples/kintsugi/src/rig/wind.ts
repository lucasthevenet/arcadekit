import { clamp, type V3 } from "./math.ts"

/** What the wind of each round does to silk, in metres per second. The last one stays, as the last stage does. */
const breeze = [1.0, 0.7, 4.2] as const
/** Gusts that travel over the lake, a little different at every place. */
export const windAt = (round: number, seconds: number, x: number): V3 => {
  const force = breeze[clamp(round, 1, breeze.length) - 1]!
  const gust = 0.5 + 0.35 * Math.sin(seconds * 1.7 + x * 1.3) + 0.25 * Math.sin(seconds * 4.3 + x * 2.1)
  return [force * gust, 0.06 * force * Math.sin(seconds * 3.1), 0.25 * force * Math.sin(seconds * 2.3 + 1)]
}
