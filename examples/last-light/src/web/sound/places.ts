import type { CourseId } from "../../road/courses.ts"
import type { Blow } from "./blows.ts"
import type { Echo } from "./echoes.ts"
import type { Setting } from "./levels.ts"
import type { Loop } from "./loops.ts"

/** The loops of the land itself. Each road uses some of them. */
export type Ambient = "sea" | "wash" | "breeze" | "moan" | "leaves"

/** What one road sounds like apart from the ride. */
export interface Place {
  readonly air: (time: number) => Partial<Record<Ambient, Setting>>
  /** The wind of the ride, against that of an open road: how loud it is, and how much of its treble is left. */
  readonly wind: { readonly gain: number; readonly tone: number }
  /** What wheels at the edge of the asphalt run through. */
  readonly verge: Extract<Loop, "gravel" | "needles">
  /** Who lives here, how loud each of them is, and the seconds from one call to the next while nobody rides. */
  readonly birds: { readonly every: number; readonly calls: readonly (readonly [call: Blow, gain: number])[] }
  /** How the place answers, and how loud, or null in the open. */
  readonly echo: { readonly of: Echo; readonly gain: number } | null
}

/** Between 0 and 1, never in step with itself. */
const swell = (t: number) => 0.6 + 0.25 * Math.sin(t * 0.61) + 0.15 * Math.sin(t * 0.273 + 1.7)

export const places: Readonly<Record<CourseId, Place>> = {
  // The sea breathes in long waves of uneven height. Foam is heard a moment after the wave has broken.
  coast: {
    air: t => ({
      sea: { gain: 0.15 * swell(t), rate: 0.6, tone: 300 + 140 * swell(t) },
      wash: { gain: 0.11 * swell(t - 1.6) ** 2, rate: 0.8, tone: 1500 },
      breeze: { gain: 0.07 * (0.6 + 0.4 * Math.sin(t * 0.37 + 0.6)), rate: 0.5, tone: 620 }
    }),
    wind: { gain: 1, tone: 1 },
    verge: "gravel",
    birds: { every: 5, calls: [["gull", 0.05], ["gull", 0.04], ["song", 0.022]] },
    echo: null
  },
  // Wind that is cut by an edge of rock sings, and its pitch follows the gusts.
  canyon: {
    air: t => ({
      moan: { gain: 0.3 * swell(t * 0.8) ** 3, rate: 0.7, tone: 290 + 190 * swell(t * 0.8 + 0.4) },
      breeze: { gain: 0.12 * swell(t * 0.7 + 3), rate: 0.55, tone: 980 }
    }),
    wind: { gain: 1.08, tone: 0.92 },
    verge: "gravel",
    birds: { every: 8, calls: [["wren", 0.05], ["hawk", 0.045]] },
    echo: { of: "walls", gain: 0.5 }
  },
  forest: {
    air: t => ({
      leaves: { gain: 0.05 * swell(t * 0.6) ** 2, rate: 0.8, tone: 2500 + 700 * swell(t * 0.6) },
      breeze: { gain: 0.09 * swell(t * 0.5 + 2), rate: 0.45, tone: 330 }
    }),
    wind: { gain: 0.82, tone: 0.66 },
    verge: "needles",
    birds: { every: 2.4, calls: [["thrush", 0.05], ["tit", 0.03], ["song", 0.016], ["woodpecker", 0.05]] },
    echo: { of: "trunks", gain: 0.34 }
  }
}
