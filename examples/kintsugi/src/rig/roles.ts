import type { Action, Fighter } from "../fight/model.ts"
import { isMove, mending } from "../fight/moves.ts"
import { joining } from "./gather.ts"
import { clamp } from "./math.ts"

/** What the body plays. Getting up and the rising attack share a name in the rules. */
type Role = Action | "wake"
export const roleOf = ({ action, waking }: Fighter): Role => action === "rise" && waking ? "wake" : action

/** Seconds in which half of the way from the last pose is gone. Attacks and hits have to read at once. */
export function haste(role: Role): number {
  if (role === "art") return 1.8 / 60
  if (isMove(role)) return 1.2 / 60
  switch (role) {
    case "hurtHigh": case "hurtLow": case "stagger": case "launched": case "held": case "broken":
      return 0.8 / 60
    case "block": case "crouchBlock": case "parry": case "land": case "jump": case "down":
      return 1.3 / 60
    case "dash": case "backdash": case "wake":
      return 1.8 / 60
    case "idle": case "walk": case "crouch": case "mend": case "whole":
      return 3.2 / 60
    case "enter": case "victory":
      return 5 / 60
    default:
      return role satisfies never
  }
}

/** Shaken by the blow that has just landed. */
export const struck = (role: Role, { stun, frame }: Fighter) =>
  role === "hurtHigh" || role === "hurtLow" || role === "stagger" || role === "broken" && frame === 0 ||
  (role === "block" || role === "crouchBlock") && stun > 0 || role === "launched" && frame < 2

/** How much of the gold inside shines through the glaze. Black lacquer shows a tenth as a deep amber. */
export function glow({ seams, stun }: Fighter, role: Role, t: number): number {
  const calm = seams * 0.0025
  if (role === "art") return calm + 0.035 * Math.exp(-(((t - 6) / 12) ** 2))
  if (role === "mend" && stun <= 0) return calm + 0.022 * clamp((t - mending.parry) / mending.pour)
  if (role === "whole") return calm + joining(t)
  if (role === "broken") return calm + 0.07 * Math.exp(-t / 5) + 0.01 * Math.exp(-t / 40)
  return calm
}
