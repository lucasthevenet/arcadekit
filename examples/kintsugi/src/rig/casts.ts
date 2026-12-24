import type { MoveId } from "../fight/moves.ts"
import type { Act } from "./acts.ts"
import type { Boxes } from "./parts.ts"
import { sagiMoves } from "./sagi-moves.ts"
import { sagiShow } from "./sagi-show.ts"
import { sagiStances } from "./sagi-stances.ts"
import { sagiBoxes, sagiBuild } from "./sagi.ts"
import type { Build } from "./skeleton.ts"
import type { Stances } from "./stances.ts"
import { tetsuMoves } from "./tetsu-moves.ts"
import { tetsuShow } from "./tetsu-show.ts"
import { tetsuStances } from "./tetsu-stances.ts"
import { tetsuBoxes, tetsuBuild } from "./tetsu.ts"

/** Everything that tells one fighter from the other: the bones, the bricks and the way of moving. */
export interface Cast {
  readonly build: Build
  readonly boxes: Boxes
  readonly acts: Stances & Readonly<Record<MoveId, Act>>
}
export const casts: readonly [Cast, Cast] = [
  { build: sagiBuild, boxes: sagiBoxes, acts: { ...sagiStances, ...sagiMoves, ...sagiShow } },
  { build: tetsuBuild, boxes: tetsuBoxes, acts: { ...tetsuStances, ...tetsuMoves, ...tetsuShow } }
]
