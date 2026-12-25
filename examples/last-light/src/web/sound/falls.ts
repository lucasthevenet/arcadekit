import type { Reason } from "../../game/game.ts"
import type { Blow } from "./blows.ts"

/** One knock of a fall: seconds after its start, what is struck, how loud, and how fast it is played. */
type Knock = readonly [at: number, what: Blow | "ground", level: number, rate: number]

/** What is heard of each kind of fall. He comes down when most of the bodies in the picture do, if nobody knows better. */
const falls: Readonly<Record<Reason, readonly Knock[]>> = {
  // Over the bonnet, which creaks under him, and down on the road.
  front: [
    [0, "bonnet", 1, 1], [0.02, "board", 0.45, 0.8], [0.2, "bonnet", 0.16, 1.5], [0.34, "board", 0.24, 1.1],
    [0.42, "bonnet", 0.1, 1.8], [0.66, "bonnet", 0.13, 1.35], [0.92, "ground", 0.7, 1], [1.17, "ground", 0.28, 1.15]
  ],
  // Flat against the tailgate, and down behind it.
  back: [
    [0, "tailgate", 1.25, 1], [0.02, "board", 0.5, 0.75], [0.25, "tailgate", 0.12, 1.45], [0.31, "board", 0.26, 1.1],
    [0.45, "board", 0.18, 1.2], [0.58, "ground", 0.5, 1.05], [0.84, "ground", 0.25, 1.2]
  ],
  side: [
    [0, "door", 1, 1], [0.05, "board", 0.35, 0.95], [0.28, "board", 0.32, 1.1], [0.42, "ground", 0.95, 1],
    [0.51, "board", 0.24, 1.2], [0.68, "ground", 0.42, 1.15], [0.83, "board", 0.15, 1.05], [0.98, "ground", 0.24, 1.05]
  ],
  rock: [
    [0, "board", 0.95, 0.72], [0.06, "board", 0.4, 1.25], [0.36, "board", 0.4, 0.95], [0.5, "ground", 1, 0.95],
    [0.58, "board", 0.3, 1.15], [0.74, "ground", 0.46, 1.1], [0.86, "board", 0.2, 1.05], [1.04, "ground", 0.26, 1.05]
  ],
  rider: [
    [0, "board", 0.55, 0.9], [0.01, "road", 0.3, 1.3], [0.05, "board", 0.35, 1.2], [0.33, "board", 0.3, 1],
    [0.48, "ground", 0.95, 1], [0.6, "board", 0.24, 1.15], [0.73, "ground", 0.44, 1.12], [1, "ground", 0.25, 1.05]
  ],
  edge: [
    [0, "board", 0.4, 0.8], [0.4, "ground", 0.9, 1], [0.63, "ground", 0.42, 1.15], [0.92, "ground", 0.25, 1.05]
  ]
}

/** The seconds until he is down, as a rule. */
export const lands = (reason: Reason) => falls[reason].find(([, what]) => what === "ground")![0]

/** A moment of a fall: the seconds since it began, and since he came down, below 0 before that. */
export interface Span {
  readonly seconds: number
  readonly down: number
}

/** What is struck after one moment of a fall and up to another. The ground is, from when he really comes down. */
export const knocks = (reason: Reason, from: Span, to: Span) =>
  falls[reason].filter(([at, what]) => {
    if (what !== "ground") return at > from.seconds && at <= to.seconds
    const late = at - lands(reason)
    return late > from.down && late <= to.down
  })
