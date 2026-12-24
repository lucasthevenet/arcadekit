import { Bit } from "../controls.ts"
import type { Action, Fighter } from "../model.ts"
import { isMove, moves } from "../moves.ts"

/** Stands for the direction of the opponent until the CPU knows which way that is. */
export const Ahead = 1 << 20
export interface Step {
  readonly press: number
  readonly makes: Action
}
const { Up, Down, Light, Heavy, Special, Grab, Art } = Bit
const jab: Step = { press: Light, makes: "jab" }
const cross: Step = { press: Light, makes: "cross" }
const kick: Step = { press: Light, makes: "kick" }
const low: Step = { press: Down | Light, makes: "low" }
const palm: Step = { press: Heavy, makes: "palm" }
const overhead: Step = { press: Ahead | Heavy, makes: "overhead" }
const launcher: Step = { press: Down | Heavy, makes: "launcher" }
const wave: Step = { press: Special, makes: "wave" }
const rush: Step = { press: Ahead | Special, makes: "rush" }
const rise: Step = { press: Down | Special, makes: "rise" }
const follow: Step = { press: Ahead | Up, makes: "jump" }
const airLight: Step = { press: Light, makes: "airLight" }
const airHeavy: Step = { press: Heavy, makes: "airHeavy" }
const dive: Step = { press: Special, makes: "dive" }
const grab: Step = { press: Grab, makes: "grab" }
const art: Step = { press: Art, makes: "art" }

/** Strings of attacks a player would practise. Each step waits for the one before it to touch. */
export const routes = {
  jab: [jab],
  jabs: [jab, cross, kick],
  jabsRush: [jab, cross, kick, rush],
  jabsWave: [jab, cross, kick, wave],
  jabsLaunch: [jab, cross, launcher, follow, airLight, airHeavy],
  jabsArt: [jab, cross, kick, art],
  low: [low],
  lows: [low, low, cross, kick],
  lowsRush: [low, cross, kick, rush],
  lowsArt: [low, cross, palm, art],
  palm: [palm],
  palmWave: [palm, wave],
  palmRush: [palm, rush],
  palmArt: [palm, art],
  overhead: [overhead],
  overheadArt: [overhead, art],
  launch: [launcher],
  launchRise: [launcher, rise],
  launchAir: [launcher, follow, airLight, airHeavy, dive],
  launchArt: [launcher, art],
  rush: [rush],
  rushArt: [rush, art],
  rise: [rise],
  wave: [wave],
  grab: [grab],
  /** Goes on from a jump that has already struck. */
  landed: [jab, cross, kick, rush],
  art: [art]
} satisfies Record<string, readonly Step[]>
export type Route = keyof typeof routes
export const isRoute = (name: string): name is Route => name in routes

/** How far away the opponent may stand for the first step to land. */
export function reach(me: Fighter, route: Route): number {
  const first: Action = routes[route][0]!.makes
  if (!isMove(first)) return 0
  const { box, step, shot } = moves[me.look][first]
  if (shot) return 9
  if (first === "grab") return box.x + box.w / 2 + 0.16
  return box.x + box.w / 2 + 0.16 + (step ? step.distance * 0.85 : 0)
}
