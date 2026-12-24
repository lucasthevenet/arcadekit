import { loudest, type Settings } from "../game/menu.ts"
import type { Bus } from "./sound.ts"

/** A step of a slider to a gain. Ears judge ratios, so a straight line would do nothing until its last steps. */
export const volume = (step: number) => (step / loudest) ** 1.5
/** The level of each bus. Blows leave room for each other below full scale, because nothing limits the sum. */
export function levels({ music, sounds }: Settings): Readonly<Record<Bus | "music", number>> {
  const loud = volume(sounds)
  return {
    music: 0.7 * volume(music),
    strikes: 0.6 * loud,
    foley: 0.62 * loud,
    calls: 0.6 * loud,
    ambience: 0.72 * loud
  }
}
