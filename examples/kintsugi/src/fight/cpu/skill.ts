import type { Level } from "../model.ts"

/** How well the CPU sees and how often it does the right thing. Everything but `delay` and `pause` is a chance. */
export interface Skill {
  /** Ticks before it notices what the opponent does. */
  readonly delay: number
  /** Ticks it may stand about between two ideas. */
  readonly pause: number
  /** How likely it is to attack at all when it has a choice. */
  readonly bold: number
  readonly guard: number
  /** Sees whether a blow has to be blocked low or high, instead of guessing. */
  readonly height: number
  readonly parry: number
  /** Answers a jump with an anti-air, and a projectile with a jump or a dash. */
  readonly air: number
  readonly punish: number
  /** Breaks out of a throw. */
  readonly tech: number
  /** Attacks while getting up. */
  readonly reversal: number
  /** Loses the thread of a combo, at each step. */
  readonly drop: number
  /** Stops a string that is being blocked. */
  readonly confirm: number
  /** 0 knows short strings, 1 specials, 2 air combos. */
  readonly routes: 0 | 1 | 2
}
export const skills: Readonly<Record<Level, Skill>> = {
  0: {
    delay: 26, pause: 44, bold: 0.45, guard: 0.35, height: 0, parry: 0, air: 0.2, punish: 0.25, tech: 0, reversal: 0.04,
    drop: 0.4, confirm: 0.2, routes: 0
  },
  1: {
    delay: 17, pause: 20, bold: 0.7, guard: 0.6, height: 0.4, parry: 0.06, air: 0.45, punish: 0.55, tech: 0.2,
    reversal: 0.12, drop: 0.15, confirm: 0.45, routes: 1
  },
  2: {
    delay: 10, pause: 7, bold: 0.9, guard: 0.8, height: 0.75, parry: 0.16, air: 0.7, punish: 0.85, tech: 0.4,
    reversal: 0.2, drop: 0.03, confirm: 0.7, routes: 2
  }
}
