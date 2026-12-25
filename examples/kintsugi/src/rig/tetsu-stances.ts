import { entrance, phaseTicks } from "../fight/model.ts"
import { gaits, mending, wakeTicks } from "../fight/moves.ts"
import { acted, carry, pose, shift, spread, type Act } from "./acts.ts"
import { stride, type Gait } from "./gait.ts"
import { clamp, mix, smooth } from "./math.ts"
import { mixPose, type Pose } from "./skeleton.ts"
import { breathing, guarding, jumping, reeling, tumbling, walking, wave, type Stances } from "./stances.ts"
import { tetsuBuild as build } from "./tetsu.ts"

/** The wrestler at rest: wide and low, the shoulders ahead of the belt, both claws ready to close. */
export const tetsuGuard: Pose = {
  whirl: [0, 0, 0], pivot: [0, 0.8, 0],
  hips: [-0.04, 0.76, 0], hipTurn: [0.18, -0.72, 0], spine: [0.26, -0.08, 0], head: [0.06, -0.42, 0],
  handL: [0.66, 1.16, -0.24], elbowL: [-0.1, -0.5, -1], wristL: [0, 0.9, 0.5],
  handR: [0.36, 0.84, 0.5], elbowR: [-0.7, -0.15, 1], wristR: [0, 0.9, 0.5],
  footL: [0.36, 0, -0.16], kneeL: [0.9, 0.3, -0.4], soleL: [0, -0.2, 0],
  footR: [-0.36, 0, 0.16], kneeR: [0.6, 0.3, 0.9], soleR: [0, -1.05, 0],
  openL: true, openR: true
}
const guard = tetsuGuard
const fists = { openL: false, openR: false }

/** Slow and heavy: the shoulders heave, and the weight goes from one leg to the other. */
const heaving = (p: Pose, t: number, size = 1): Pose => {
  const q = shift(breathing(p, t, { period: 124, size: 1.5 * size }), wave(t, 260) * 0.018 * size, 0)
  return pose(q, {
    hipTurn: [q.hipTurn[0], q.hipTurn[1] + wave(t, 260, 0.2) * 0.03 * size, q.hipTurn[2] + wave(t, 260) * 0.02 * size]
  })
}

const pace: Gait = {
  cycle: 0.92, duty: 0.62, lift: 0.13, middle: 0, wide: 0.17, landing: -0.22, push: 0.4, bob: 0.022, sway: 0.15,
  twist: 0.26,
  toes: [-0.3, -0.7, 0]
}
const walk = walking(
  1, pose(guard, { hips: [0, 0.8, 0], spine: [0.32, -0.08, 0] }),
  pose(guard, { hips: [-0.06, 0.79, 0], spine: [0.16, -0.08, 0] }),
  pace, { ...pace, cycle: 0.76, landing: 0.2, push: 0.2, lift: 0.1 }
)

/** Fists on the water, as a wrestler waits for the charge. */
const low: Pose = pose(guard, fists, {
  hips: [-0.14, 0.52, 0], hipTurn: [0.5, -0.65, 0], spine: [0.32, -0.05, 0], head: [-0.1, -0.42, 0],
  footL: [0.24, 0, -0.2], kneeL: [0.8, 0.5, -0.7], footR: [-0.38, 0, 0.18], soleR: [0.5, -0.8, 0],
  kneeR: [0.7, 0.2, 0.9],
  handL: [0.62, 0.3, -0.24], elbowL: [-0.2, 0.2, -1], wristL: [0, 0.9, 0], handR: [0.46, 0.22, 0.36],
  elbowR: [-0.5, 0.1, 1], wristR: [0, 0.9, 0]
})
const crouch: Act = ({ t }) => heaving(low, t, 0.6)

const squat = pose(low, {
  hips: [-0.04, 0.54, 0], hipTurn: [0.4, -0.7, 0], handL: [-0.1, 0.64, -0.5], elbowL: [-1, 0.2, -0.4],
  handR: [-0.4, 0.7, 0.56], elbowR: [-1, 0.2, 0.4]
})
const rising = pose(guard, fists, {
  hips: [0, 0.96, 0], hipTurn: [0.05, -0.7, 0], spine: [-0.1, -0.1, 0], head: [-0.2, -0.42, 0],
  footL: [0.3, 0.3, -0.18], soleL: [0.5, -0.2, 0], kneeL: [1, 0.5, -0.5], footR: [-0.3, 0.08, 0.16],
  soleR: [0.9, -0.5, 0], kneeR: [0.9, 0, 0.6],
  handL: [0.42, 1.9, -0.44], elbowL: [0.3, -0.7, -0.8], handR: [0, 1.86, 0.52], elbowR: [-0.2, -0.7, 0.9]
})
const leap = {
  squat, rising,
  top: pose(rising, {
    hipTurn: [0.3, -0.7, 0], spine: [0.3, -0.1, 0], head: [0.15, -0.42, 0], footL: [0.34, 0.5, -0.24],
    kneeL: [0.8, 0.8, -0.7], footR: [-0.2, 0.44, 0.26], kneeR: [0.7, 0.6, 0.9],
    handL: [0.6, 1.4, -0.6], handR: [0.1, 1.4, 0.72]
  }),
  falling: pose(rising, {
    hipTurn: [0.2, -0.7, 0], spine: [0.25, -0.1, 0], head: [0.25, -0.42, 0], footL: [0.36, 0.16, -0.22],
    soleL: [0, -0.2, 0], footR: [-0.28, 0.16, 0.22], soleR: [0.2, -0.8, 0],
    handL: [0.5, 1.6, -0.6], handR: [-0.1, 1.6, 0.7]
  })
}
const land: Act = ({ t, left }) =>
  mixPose(pose(squat, {
    hips: [0, 0.48, 0], handL: [0.56, 0.7, -0.6], elbowL: [0, 0, -1], handR: [0.1, 0.7, 0.72], elbowR: [-0.4, 0, 1]
  }), guard, smooth(0.4, 1, t / Math.max(6, t + left)))

/** A shoulder thrown forward, and the legs hurrying after it. */
const dash = acted(build, () => {
  const charge = pose(guard, fists, {
    hips: [0.1, 0.7, 0], hipTurn: [0.6, -1.0, 0], spine: [0.35, -0.2, 0], head: [-0.15, -0.4, 0],
    footL: [0.42, 0.08, -0.12], soleL: [-0.2, -0.1, 0], footR: [-0.62, 0.02, 0.14], soleR: [0.9, -0.3, 0],
    kneeR: [1, 0, 0.4],
    handL: [0.5, 0.96, -0.12], elbowL: [0.6, 0, -0.8], handR: [-0.36, 0.9, 0.5], elbowR: [-0.9, 0.3, 0.5]
  })
  const n = gaits[1].dashTicks
  return [
    [0, pose(guard, { hips: [-0.1, 0.68, 0], hipTurn: [0.4, -0.8, 0] })], [n * 0.22, charge, "snap"],
    [n * 0.55, pose(charge, {
      footL: [-0.4, 0.04, -0.12], soleL: [0.8, 0, 0], footR: [0.3, 0.12, 0.14], soleR: [0, -0.3, 0],
      hips: [0.12, 0.74, 0]
    }), "flow"],
    [n * 0.8, pose(charge, {
      footL: [0.4, 0, -0.14], soleL: [0, -0.1, 0], footR: [-0.4, 0, 0.16], hips: [0.02, 0.68, 0],
      hipTurn: [0.3, -0.8, 0]
    }), "flow"],
    [n, guard]
  ]
})
const backdash = acted(build, () => {
  const n = gaits[1].backdashTicks
  const hop = pose(guard, {
    hips: [-0.1, 0.86, 0], hipTurn: [0.35, -0.75, 0], spine: [0.35, 0, 0], footL: [0.5, 0.1, -0.16],
    soleL: [-0.2, -0.2, 0], footR: [-0.12, 0.08, 0.18], soleR: [0.4, -0.8, 0],
    handL: [0.8, 1.06, -0.4], wristL: [0, 0.9, -0.3], handR: [0.6, 0.9, 0.6], wristR: [0, 0.9, -0.3]
  })
  return [
    [0, pose(guard, { hips: [0, 0.64, 0] })], [n * 0.3, hop, "snap"],
    [n * 0.56, pose(hop, { footR: [-0.34, 0.02, 0.18] }), "line"],
    [n * 0.74, pose(guard, { hips: [-0.12, 0.62, 0], hipTurn: [0.3, -0.72, 0], footR: [-0.46, 0, 0.18] }), "soft"],
    [n, guard]
  ]
})

/** Two forearms like temple doors, closed in front of the mask. */
const shield = pose(guard, fists, {
  hips: [-0.1, 0.72, 0], hipTurn: [0.12, -0.62, 0], spine: [0.22, 0, 0], head: [0.24, -0.4, 0],
  handL: [0.52, 1.5, -0.13], elbowL: [0.35, -1, -0.25], wristL: [0, 0.2, 0], handR: [0.48, 1.46, 0.15],
  elbowR: [0.3, -1, 0.35], wristR: [0, 0.2, 0]
})
const lowShield = pose(low, {
  hips: [-0.16, 0.52, 0], hipTurn: [0.22, -0.6, 0], spine: [0.26, 0, 0], head: [0.26, -0.4, 0],
  handL: [0.5, 1.12, -0.13], elbowL: [0.35, -1, -0.25], wristL: [0, 0.2, 0], handR: [0.46, 1.08, 0.15],
  elbowR: [0.3, -1, 0.35], wristR: [0, 0.2, 0]
})

const kneeling = pose(guard, {
  hips: [-0.08, 0.5, 0], hipTurn: [0.12, -0.55, 0], spine: [0.3, -0.05, 0], head: [0.42, -0.5, 0.05],
  footL: [0.34, 0, -0.2], soleL: [0, -0.2, 0], kneeL: [0.8, 0.8, -0.5], footR: [-0.5, 0, 0.18], soleR: [1.1, -0.2, 0],
  kneeR: [0.9, -0.9, 0.5],
  handL: [0.4, 0.72, -0.06], elbowL: [0.2, -0.5, -1], wristL: [0, 1.2, 0], handR: [0.32, 0.86, 0.34],
  elbowR: [0.1, -0.7, 1], wristR: [0, 1.2, 0.1]
})
const mend: Act = ({ t, left }) => {
  const pour = smooth(mending.parry * 0.5, mending.parry + 12, t)
  const tide = wave(t, 52) * pour
  const p = pose(kneeling, {
    hips: [-0.08, 0.5 + 0.01 * tide, 0], spine: [mix(0.1, 0.3, pour) + 0.03 * tide, -0.05, 0],
    head: [mix(0.05, 0.42, pour), -0.5, 0.05],
    handL: [mix(0.5, 0.4, pour), 0.72 - 0.03 * tide, -0.06],
    handR: [mix(0.46, 0.32, pour), mix(1.04, 0.86, pour) + 0.05 * tide, 0.34]
  })
  return left > 0 ? mixPose(guard, p, smooth(0, 1, left / mending.lower)) : p
}
/** Swats the blow aside with the back of one arm, chest out. */
const parry = acted(build, () => {
  const swat = pose(guard, {
    hips: [0.02, 0.8, 0], hipTurn: [-0.05, -0.9, 0], spine: [-0.1, -0.25, 0], head: [-0.12, -0.42, 0.05],
    handL: [0.66, 1.52, -0.5], elbowL: [0.5, -0.9, 0.1], wristL: [0, 0, 0.5], openL: false,
    handR: [-0.24, 0.92, 0.6], elbowR: [-0.8, 0.2, 0.8], wristR: [0, 0.6, 0.4]
  })
  return [[0, swat], [9, pose(swat, { handL: [0.68, 1.5, -0.56], hips: [0.03, 0.81, 0] }), "snap"], [24, guard]]
})

const struckHigh = pose(guard, {
  hips: [-0.06, 0.78, 0], hipTurn: [-0.2, -0.66, 0.06], spine: [-0.35, -0.1, 0], head: [-0.75, -0.4, 0.12],
  handL: [0.62, 1.36, -0.52], elbowL: [0, -0.6, -0.9], wristL: [0, 0.4, -0.5], handR: [0.16, 1.06, 0.74],
  elbowR: [-0.6, -0.3, 0.8], wristR: [0, 0.4, -0.5],
  footL: [0.4, 0.05, -0.16], soleL: [-0.3, -0.2, 0], footR: [-0.44, 0, 0.16]
})
const hurtHigh = reeling(guard, struckHigh, pose(guard, {
  hips: [-0.12, 0.7, 0], hipTurn: [0.24, -0.7, 0], spine: [0.36, -0.05, 0], head: [0.3, -0.42, 0],
  handL: [0.5, 0.84, -0.34], handR: [0.2, 0.8, 0.5]
}))
const hurtLow = reeling(guard, pose(guard, {
  hips: [-0.24, 0.66, 0], hipTurn: [0.6, -0.7, 0], spine: [0.55, 0, 0], head: [0.5, -0.45, 0.05],
  handL: [0.5, 0.62, -0.26], elbowL: [-0.2, -0.2, -1], wristL: [0, 0.4, -0.4], handR: [0.36, 0.56, 0.4],
  elbowR: [-0.4, 0, 1], wristR: [0, 0.4, -0.4],
  footR: [-0.4, 0.02, 0.16]
}), pose(guard, {
  hips: [-0.16, 0.7, 0], hipTurn: [0.35, -0.7, 0], spine: [0.42, 0, 0], head: [0.22, -0.42, 0],
  handL: [0.54, 0.86, -0.3], handR: [0.28, 0.8, 0.46]
}))
/** Like a bell that has been rung: he sways on the spot, and one knee nearly goes. */
const stagger = spread(build, 20, () => [
  [0, pose(struckHigh, {
    hips: [-0.12, 0.8, 0], spine: [-0.42, 0, -0.12], head: [-0.6, -0.4, -0.2], handL: [0.5, 1.6, -0.6],
    handR: [-0.3, 1.4, 0.7], footL: [0.4, 0.1, -0.16], soleL: [-0.4, -0.2, 0]
  })],
  [0.32, pose(guard, {
    hips: [-0.2, 0.7, 0.04], hipTurn: [0.15, -0.9, 0.18], spine: [0.2, 0, 0.18], head: [0.2, -0.45, 0.25],
    handL: [0.4, 0.9, -0.66], handR: [-0.1, 0.8, 0.7], footL: [0.12, 0, -0.18], footR: [-0.5, 0.08, 0.2]
  })],
  [0.64, pose(guard, {
    hips: [-0.12, 0.56, 0], hipTurn: [0.35, -0.6, -0.12], spine: [0.45, 0, -0.12], head: [0.5, -0.42, -0.18],
    handL: [0.44, 0.52, -0.3], handR: [0.2, 0.44, 0.5], footL: [0.3, 0, -0.18], footR: [-0.46, 0, 0.18],
    soleR: [0.5, -0.7, 0]
  })],
  [1, guard]
])

const blown = pose(guard, {
  hips: [0, 0.95, 0], pivot: [0, 0.95, 0], hipTurn: [-0.2, -0.66, 0], spine: [-0.3, -0.05, 0], head: [-0.5, -0.45, 0.1],
  handL: [0.5, 1.62, -0.62], elbowL: [0.2, -0.6, -0.8], wristL: [0, 0.4, -0.5], handR: [0.34, 1.46, 0.7],
  elbowR: [0, -0.6, 0.9], wristR: [0, 0.4, -0.5],
  footL: [0.46, 0.3, -0.2], soleL: [0.3, 0, 0], kneeL: [1, 0.5, -0.4], footR: [0.24, 0.16, 0.24], soleR: [0.4, -0.4, 0],
  kneeR: [0.9, 0.3, 0.7]
})
const flat = 0.13
/** On the back: what was ahead is now up, and what was up now points away from the opponent. */
const lying = carry(pose(guard, {
  whirl: [Math.PI / 2, 0, 0], pivot: [0, 0.9, 0], hips: [0, 0.9, 0], hipTurn: [0.05, -0.4, 0], spine: [0.05, 0.1, 0],
  head: [-0.05, -0.6, 0],
  handL: [0, 1.5, -0.78], elbowL: [0.5, -0.2, -0.8], wristL: [0, 0.3, -0.3], handR: [0, 1.16, 0.74],
  elbowR: [0.6, -0.2, 0.8], wristR: [0, 0.3, -0.3],
  footL: [0, 0.34, -0.22], soleL: [0.1, -0.2, 0], kneeL: [1, 0, -0.4], footR: [-0.02, 0.14, 0.28],
  soleR: [0.4, -0.6, 0], kneeR: [0.8, 0, 0.8]
}), 0, flat - 0.9)
const down = acted(build, () => [
  [0, pose(lying, {
    footL: [0.4, -0.44, -0.2], footR: [0.4, -0.56, 0.26], hipTurn: [0.25, -0.4, 0], handL: [0.36, 0.7, -0.6],
    handR: [0.36, 0.4, 0.6]
  })],
  [5, pose(lying, { hips: [0.05, flat, 0], hipTurn: [-0.1, -0.4, 0] }), "snap"], [14, lying]
], 0)
/** Sits up like a tide coming in, plants a fist and heaves the shoulders after it. */
const wake = spread(build, wakeTicks, () => [
  [0, lying],
  [0.36, pose(guard, fists, {
    whirl: [0.5, 0, 0], pivot: [0, 0.3, 0], hips: [-0.1, 0.24, 0], hipTurn: [0.3, -0.6, 0], spine: [0.6, 0, 0],
    head: [0.5, -0.6, 0],
    footL: [0.5, -0.02, -0.2], kneeL: [0.7, 1, -0.4], footR: [0.34, 0, 0.3], kneeR: [0.6, 0.8, 0.8],
    handL: [0.3, 0.6, -0.4], handR: [-0.4, 0.16, 0.5], elbowR: [-0.8, 0.2, 0.6]
  })],
  [0.66, pose(low, {
    hips: [-0.1, 0.5, 0], head: [0.3, -0.42, 0], handL: [0.3, 0.72, -0.3], elbowL: [0.2, 0, -1], handR: [0.3, 0.06, 0.4]
  })],
  [0.84, pose(guard, {
    hips: [-0.04, 0.72, 0], hipTurn: [0.3, -0.7, 0], spine: [0.35, 0, 0], head: [-0.1, -0.42, 0],
    handL: [0.7, 0.9, -0.5], handR: [0.3, 0.8, 0.7]
  })],
  [1, guard]
])
const held = acted(build, () => [
  [0, pose(guard, {
    hips: [0, 0.86, 0], pivot: [0, 0.95, 0], hipTurn: [0, -0.7, 0], spine: [0, 0, 0], head: [-0.2, -0.42, 0],
    handL: [0.44, 1.3, -0.36], handR: [0.4, 1.16, 0.4], footL: [0.24, 0, -0.16], footR: [-0.24, 0, 0.16]
  })],
  [8, pose(blown, {
    whirl: [0.25, 0, 0], footL: [0.3, 0.04, -0.2], footR: [-0.1, 0, 0.2], handL: [0.5, 1.4, -0.6],
    handR: [0.36, 1.2, 0.7]
  })],
  [16, pose(blown, { whirl: [0.75, 0, 0], footL: [0.4, 0.2, -0.22], footR: [0.1, 0.1, 0.24] }), "hit"]
])

/** The guardian at the temple gate: one fist raised, one claw pressing down, the mouth of the mask open. */
export const guardian = pose(guard, {
  hips: [0, 0.8, 0], hipTurn: [-0.05, -0.75, -0.08], spine: [-0.12, -0.15, 0], head: [0.02, -0.55, 0.06],
  handR: [-0.42, 1.84, 0.42], elbowR: [-0.7, -0.6, 0.5], wristR: [0, 0.4, -0.2], openR: false,
  handL: [0.62, 0.92, -0.36], elbowL: [0.1, 0.2, -1], wristL: [0, -1.2, 1.1], openL: true,
  footL: [0.42, 0, -0.18], footR: [-0.4, 0, 0.16]
})
const standing = pose(guard, fists, {
  hips: [0, 0.89, 0], hipTurn: [0.05, -0.55, 0], spine: [0.12, 0, 0], head: [0.3, -0.5, 0], handL: [0.24, 0.72, -0.44],
  elbowL: [-0.3, 0, -1], wristL: [0, 0, 0],
  handR: [0.0, 0.68, 0.5], elbowR: [-0.4, 0, 1], wristR: [0, 0, 0], footL: [0.12, 0, -0.18], footR: [-0.1, 0, 0.18],
  soleR: [0, -0.8, 0]
})
const tread: Gait = { ...pace, cycle: 0.84, duty: 0.66, lift: 0.17, bob: 0.03, sway: 0.2, twist: 0.3, landing: -0.25 }
/** Lifts one leg out to the side, holds it, and stamps the lake flat. */
const stamp = acted(build, () => {
  const from = entrance.to + 4
  const at = (u: number) => mix(from, phaseTicks.enter, u)
  const high = pose(guard, {
    hips: [0.1, 0.87, -0.1], hipTurn: [0.35, -0.85, -0.3], spine: [0.15, 0, -0.15], head: [0.05, -0.5, -0.1],
    footL: [0.1, 0, -0.16],
    footR: [-0.78, 0.92, 0.32], soleR: [0.5, -1, -0.3], kneeR: [-0.2, 1, 0.5], handL: [0.5, 0.74, -0.4],
    handR: [-0.2, 0.86, 0.62]
  })
  return [
    [from, standing],
    [at(0.12), pose(standing, { hips: [0.02, 0.8, -0.04], spine: [0.3, 0, 0], footR: [-0.2, 0.02, 0.2] })],
    [at(0.34), high], [at(0.46), pose(high, { hips: [0.1, 0.88, -0.1], footR: [-0.78, 1.0, 0.32] })],
    [at(0.56), pose(guard, {
      hips: [-0.02, 0.56, 0], hipTurn: [0.25, -0.7, 0], spine: [0.3, 0, 0], footR: [-0.42, 0, 0.2],
      handL: [0.6, 0.66, -0.5], handR: [0.1, 0.62, 0.7]
    }), "hit"],
    [at(0.66), pose(guard, {
      hips: [-0.02, 0.6, 0], hipTurn: [0.2, -0.7, 0], footR: [-0.42, 0, 0.2], handL: [0.62, 0.72, -0.5],
      handR: [0.1, 0.7, 0.7]
    }), "snap"],
    [at(1), guard]
  ]
}, 0.5)
/** Comes on like a landslide with the arms hanging, and stamps before the fight as a wrestler does. */
const enter: Act = cue => {
  const { t } = cue
  const { from, to, distance } = entrance
  if (t >= to + 4) return stamp(cue)
  const step = stride(standing, tread, clamp(t - from, 0, to - from) * distance / (to - from) + 0.08)
  return mixPose(standing, step, smooth(from - 10, from + 4, t) * (1 - smooth(to - 6, to + 4, t)))
}

const boast = acted(build, () => {
  const proud = pose(guard, fists, {
    hips: [0, 0.86, 0], hipTurn: [-0.08, -0.85, 0], spine: [-0.12, -0.1, 0], head: [0, -0.6, 0],
    handL: [0.4, 1.0, -0.5], elbowL: [0.3, 0.3, -1], handR: [-0.3, 1.0, 0.5], elbowR: [-0.8, 0.4, 0.8]
  })
  const beat = (left: boolean) => pose(proud, left
    ? { handL: [0.2, 1.24, 0.02], elbowL: [0.6, 0.1, -0.8], handR: [-0.3, 1.36, 0.7], hipTurn: [-0.05, -0.95, 0] }
    : { handR: [0.12, 1.22, 0.2], elbowR: [-0.5, 0.1, 1], handL: [0.62, 1.4, -0.6], hipTurn: [-0.05, -0.65, 0] })
  const laugh = pose(proud, {
    hips: [0, 0.88, 0], spine: [-0.26, -0.1, 0], head: [-0.45, -0.6, 0.05], handL: [0.12, 0.92, -0.3],
    elbowL: [0.1, 0.2, -1], wristL: [0, 0, 0.8],
    handR: [-0.16, 0.92, 0.24], elbowR: [-0.7, 0.2, 0.9], wristR: [0, 0, 0.8]
  })
  return [
    [0, guard], [14, proud], [24, beat(false), "hit"], [34, beat(true), "hit"], [44, beat(false), "hit"],
    [54, beat(true), "hit"],
    [74, pose(proud, {
      handL: [0.7, 1.5, -0.7], handR: [-0.4, 1.5, 0.8], spine: [-0.2, -0.1, 0], head: [-0.3, -0.6, 0]
    })],
    [104, laugh]
  ]
}, 0.6)
/** Beats the chest like a bell, then laughs with the fists on the hips. */
const victory: Act = cue => {
  const { t } = cue
  const mirth = smooth(96, 116, t)
  const p = heaving(boast(cue), t, 0.8)
  const shake = Math.abs(Math.sin(t * 0.21)) * mirth * (0.55 + 0.45 * wave(t, 170))
  return pose(shift(p, 0, shake * 0.014), {
    spine: [p.spine[0] - 0.05 * shake, p.spine[1], p.spine[2]], head: [p.head[0] + 0.14 * shake, p.head[1], p.head[2]]
  })
}

export const tetsuStances: Stances = {
  enter, idle: ({ t }) => heaving(guard, t), walk, crouch, jump: jumping(1, guard, leap), land, dash, backdash,
  block: guarding(shield, 0.8), crouchBlock: guarding(lowShield, 0.8), mend, parry, hurtHigh, hurtLow, stagger,
  launched: tumbling(blown, flat), down, wake, held,
  broken: () => pose(struckHigh, {
    hips: [-0.04, 0.82, 0], spine: [-0.5, -0.1, 0], head: [-0.9, -0.42, 0.1], handR: [-0.1, 1.5, 0.8],
    footL: [0.42, 0.14, -0.16]
  }),
  whole: ({ t }) => mixPose(guardian, guard, smooth(phaseTicks.whole - 40, phaseTicks.whole - 6, t)), victory
}
