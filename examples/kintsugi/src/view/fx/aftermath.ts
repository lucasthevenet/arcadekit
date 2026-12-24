import type { Impact, Look } from "../../fight/model.ts"
import type { Print, Shock } from "../../render/shot.ts"
import { clamp, smooth, type V3 } from "../../rig/math.ts"

/** What a blow still does to the light, the lens and the camera, a number of ticks after it. */
export interface Aftermath {
  readonly light: V3
  readonly radius: number
  readonly shocks: readonly Shock[]
  /** 0..1 */
  readonly shake: number
  readonly flash: number
  /** 0..1, how far the light of the whole stage whitens. */
  readonly struck: number
  readonly print?: Pick<Print, "style" | "amount">
  /** Colours that part at the edge of the lens. */
  readonly split: number
}

const gold: V3 = [1, 0.58, 0.22]
const cold: V3 = [0.45, 0.68, 1]
const red: V3 = [1, 0.26, 0.08]

interface Force {
  readonly tint: V3
  /** Brightness on the first tick, and the ticks until a third of it is left. */
  readonly glow: number
  readonly lasts: number
  readonly shake: number
  /** Metres that the ring bends the picture, how wide it grows, and when each ring starts. */
  readonly push: number
  readonly reach: number
  readonly rings: readonly number[]
  readonly flash: number
  /** Ticks of the black and red print, then of the black and white one. */
  readonly print?: readonly [blood: number, ink: number]
}
function forceOf({ kind, strength }: Impact, author: Look): Force {
  const none: Force = { tint: gold, glow: 0, lasts: 1, shake: 0, push: 0, reach: 0, rings: [], flash: 0 }
  switch (kind) {
    case "hit":
    case "heavy": {
      const force = clamp(Math.max(kind === "heavy" ? 2 : 1, strength), 1, 4)
      return {
        tint: gold, glow: 7 + force * 8, lasts: 2.5 + force * 1.2, shake: [0, 0.16, 0.42, 0.8, 1][force]!,
        push: [0, 0, 0.045, 0.085, 0.11][force]!, reach: 0.7 + force * 0.55, rings: force >= 2 ? [0] : [],
        flash: [0, 0, 0.4, 0.75, 1][force]!, ...(force >= 3 ? { print: [2, 3] as const } : {})
      }
    }
    case "block":
      return { ...none, tint: cold, glow: 5 + strength * 2, lasts: 2, shake: 0.08 + strength * 0.07 }
    case "parry":
      return { ...none, glow: 22, lasts: 7, shake: 0.2, push: 0.055, reach: 1.9, rings: [0, 5], flash: 0.45 }
    case "clash":
      return { ...none, glow: 20, lasts: 4, shake: 0.4, push: 0.05, reach: 1.6, rings: [0], flash: 0.4 }
    case "throw":
      // Only the catch. The slam that follows is a heavy blow.
      return { ...none, glow: 10, lasts: 3, shake: 0.2, push: 0.022, reach: 0.9, rings: [0] }
    case "break":
      return {
        tint: [1, 0.5, 0.17], glow: 60, lasts: 26, shake: 1, push: 0.15, reach: 4.6, rings: [0, 6, 15], flash: 1,
        print: [4, 6]
      }
    case "mend":
      return { ...none, glow: 10, lasts: 12, push: 0.014, reach: 1, rings: [0] }
    case "art":
      return {
        ...none, tint: author ? red : gold, glow: 30, lasts: 12, shake: 0.6, push: 0.09, reach: 3, rings: [0, 8],
        flash: 0.8
      }
    case "burst":
      return {
        ...none, tint: author ? red : cold, glow: 11, lasts: 4, shake: author ? 0.22 : 0.08, push: 0.02, reach: 0.9,
        rings: [0]
      }
    case "shot":
      return {
        ...none, tint: author ? red : cold, glow: 12, lasts: 4, shake: author ? 0.25 : 0.1, push: 0.025, reach: 0.9,
        rings: [0]
      }
    case "land":
      return { ...none, shake: strength * 0.12 }
    case "dash":
      return none
    default: {
      const missing: never = kind
      return missing
    }
  }
}

/** Blows this old no longer do anything but light the scene. */
export const longest = 90

export function aftermath(impact: Impact, author: Look, at: V3, age: number): Aftermath {
  const f = forceOf(impact, author)
  const left = Math.exp(-age / f.lasts)
  const glow = f.glow * left
  const [blood = 0, ink = 0] = f.print ?? []
  const print: Aftermath["print"] = age < blood
    ? { style: "blood", amount: 1 }
    : age < blood + ink ? { style: "ink", amount: 1 - smooth(blood + ink - 2, blood + ink, age) } : undefined
  return {
    light: [f.tint[0] * glow, f.tint[1] * glow, f.tint[2] * glow], radius: 3 + f.glow * 0.09,
    shocks: f.rings.filter(start => age >= start).map(start => {
      const old = age - start
      return { at, radius: 0.12 + f.reach * (1 - Math.exp(-old / 9)), push: f.push * Math.exp(-old / 6.5) }
    }).filter(shock => shock.push > 0.0015),
    shake: f.shake * Math.exp(-age / (5 + f.shake * 9)),
    flash: f.flash * clamp(1 - age / 2.4),
    struck: impact.kind === "break" ? Math.exp(-age / 16) : 0,
    ...(print && print.amount > 0 ? { print } : {}),
    split: f.shake * Math.exp(-age / 5)
  }
}
