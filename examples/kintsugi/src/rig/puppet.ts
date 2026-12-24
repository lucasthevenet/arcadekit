import type { Limb } from "../fight/moves.ts"
import type { Body } from "../render/shot.ts"
import type { Moment } from "../view/moment.ts"
import type { V3 } from "./math.ts"
import { sagiBuild } from "./sagi.ts"
import { solve, stand, type Pose } from "./skeleton.ts"
import { tetsuBuild } from "./tetsu.ts"

/** Turns the state of one fighter into a posed body. It keeps the momentum of skirts, cords and loose pieces. */
export interface Puppet {
  update(moment: Moment): Body
  /** Where a part of the body is now, for trails, splashes and lights. */
  limb(limb: Limb): V3
}

const still = { pitch: 0, yaw: 0, roll: 0 }
const guard: Pose = {
  pelvis: { at: [0, 0.88, 0], turn: { pitch: 0.08, yaw: -0.75, roll: 0 } },
  spine: { pitch: 0.12, yaw: 0.1, roll: 0 },
  head: { pitch: 0.05, yaw: -0.25, roll: 0 },
  handL: { at: [0.44, 1.34, -0.02], pole: [-0.2, -1, -0.5], bend: still },
  handR: { at: [0.26, 1.24, 0.22], pole: [-0.3, -1, 0.6], bend: still },
  footL: { at: [0.32, 0.08, -0.10], pole: [1, 0.1, -0.1], bend: { pitch: 0, yaw: -0.15, roll: 0 } },
  footR: { at: [-0.34, 0.08, 0.12], pole: [0.8, 0.1, 0.5], bend: { pitch: 0, yaw: -0.8, roll: 0 } },
  palmL: true,
  palmR: false
}

export function createPuppet(seat: 0 | 1): Puppet {
  let hand: V3 = [0, 1, 0]
  return {
    update({ duel, at }) {
      const fighter = duel.fighters[seat]
      const { x, y } = at[seat]
      const frames = stand(solve(fighter.look === 0 ? sagiBuild : tetsuBuild, guard), x, y, 0, fighter.facing)
      hand = frames[12]!.at
      return { look: fighter.look, frames, palms: { L: guard.palmL, R: guard.palmR }, heat: 0, wounds: [], cords: [] }
    },
    limb: () => hand
  }
}
