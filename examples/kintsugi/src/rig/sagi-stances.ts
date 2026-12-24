import { entrance, phaseTicks } from "../fight/model.ts"
import { gaits, mending, wakeTicks } from "../fight/moves.ts"
import { acted, carry, pose, spread, type Act } from "./acts.ts"
import { stride, type Gait } from "./gait.ts"
import { clamp, mix, smooth } from "./math.ts"
import { sagiBuild as build } from "./sagi.ts"
import { mixPose, type Pose } from "./skeleton.ts"
import { breathing, guarding, jumping, reeling, tumbling, walking, wave, type Stances } from "./stances.ts"

/** The heron at rest: upright, on the back leg, the front hand a blade and the back hand raised like a wing. */
export const sagiGuard: Pose = {
  whirl: [0, 0, 0], pivot: [0, 0.9, 0],
  hips: [-0.02, 0.93, 0], hipTurn: [0.02, -0.75, 0], spine: [0.06, -0.12, 0.02], head: [0.04, -0.36, 0.03],
  handL: [0.5, 1.3, -0.08], elbowL: [-0.1, -1, -0.35], wristL: [0, 0.2, 0.35],
  handR: [-0.36, 1.5, 0.2], elbowR: [-0.75, -0.7, 0.5], wristR: [0.1, -0.4, -0.7],
  footL: [0.24, 0, -0.04], kneeL: [1, 0.1, -0.05], soleL: [0.42, -0.12, 0],
  footR: [-0.16, 0, 0.08], kneeR: [1, 0.1, 0.45], soleR: [0, -0.75, 0],
  openL: true, openR: true
}
const guard = sagiGuard
const breath = { period: 150, size: 1 }
const spun = -2 * Math.PI

const pace: Gait = {
  cycle: 1.06, duty: 0.58, lift: 0.17, middle: 0, wide: 0.05, landing: 0.25, push: 0.75, bob: 0.012, sway: 0.05,
  twist: 0.12,
  toes: [-0.15, -0.35, 0]
}
const walk = walking(
  0, pose(guard, { hips: [0.02, 0.92, 0], spine: [0.12, -0.12, 0.02] }),
  pose(guard, { hips: [-0.04, 0.92, 0], spine: [-0.02, -0.12, 0.02] }),
  pace, { ...pace, cycle: 0.86, landing: 0.5, push: 0.3, lift: 0.1 }
)

/** Low on the back heel, one knee over the water. */
export const sagiLow: Pose = pose(guard, {
  hips: [-0.06, 0.46, 0], hipTurn: [0.12, -0.8, 0], spine: [0.16, -0.1, 0], head: [0.05, -0.38, 0.03],
  footL: [0.3, 0, -0.05], soleL: [0, -0.15, 0], kneeL: [0.8, 0.8, -0.1],
  footR: [-0.24, 0, 0.12], soleR: [0.85, -0.35, 0], kneeR: [1, -0.2, 0.5],
  handL: [0.48, 0.92, -0.06], handR: [-0.32, 1.06, 0.34], elbowR: [-0.8, -0.5, 0.5]
})
const low = sagiLow
const crouch: Act = ({ t }) => breathing(low, t, { period: 150, size: 0.7 })

const squat = pose(low, {
  hips: [-0.02, 0.6, 0], hipTurn: [0.3, -0.7, 0], handL: [-0.1, 0.8, -0.4], handR: [-0.4, 0.8, 0.4],
  elbowR: [-1, 0, 0.4], elbowL: [-1, 0, -0.4]
})
const upward = pose(guard, {
  hips: [0, 1.0, 0], hipTurn: [0.02, -0.7, 0], spine: [-0.12, -0.1, 0], head: [-0.15, -0.35, 0],
  footL: [0.16, 0.36, -0.04], soleL: [1.0, 0, 0], kneeL: [1, 0.3, 0], footR: [-0.2, 0.04, 0.08], soleR: [1.25, -0.2, 0],
  kneeR: [1, 0, 0.1],
  handL: [0.16, 1.9, -0.42], elbowL: [0, -0.7, -0.8], wristL: [0, 1, 0.4], handR: [-0.24, 1.86, 0.42],
  elbowR: [-0.2, -0.7, 0.8], wristR: [0, 1, 0.4]
})
const leap = {
  squat, rising: upward,
  top: pose(upward, {
    hipTurn: [0.15, -0.65, 0], spine: [0.1, -0.1, 0], head: [0.1, -0.35, 0], footL: [0.26, 0.56, -0.04],
    kneeL: [1, 0.6, 0], footR: [-0.42, 0.42, 0.08],
    handL: [0.3, 1.5, -0.62], elbowL: [-0.2, -0.5, -0.8], handR: [-0.46, 1.46, 0.56], elbowR: [-0.3, -0.5, 0.8]
  }),
  falling: pose(upward, {
    hipTurn: [0.12, -0.7, 0], spine: [0.16, -0.1, 0], head: [0.2, -0.35, 0], footL: [0.2, 0.12, -0.04],
    soleL: [0.7, 0, 0], footR: [-0.14, 0.22, 0.08],
    soleR: [0.9, 0, 0], handL: [0.2, 1.74, -0.5], handR: [-0.44, 1.7, 0.46]
  })
}
const land: Act = ({ t, left }) =>
  mixPose(pose(squat, {
    handL: [0.1, 1.0, -0.5], handR: [-0.4, 1.1, 0.46], hips: [0, 0.56, 0]
  }), guard, smooth(0.4, 1, t / Math.max(5, t + left)))

const dash = acted(build, () => {
  const glide = pose(guard, {
    hips: [0.06, 0.78, 0], hipTurn: [0.55, -0.6, 0], spine: [0.15, -0.1, 0], head: [-0.05, -0.35, 0],
    footL: [0.2, 0.06, -0.04], soleL: [0.6, 0, 0], kneeL: [1, 0.2, 0], footR: [-0.72, 0.1, 0.08], soleR: [1.15, 0, 0],
    kneeR: [1, -0.5, 0.1],
    handL: [-0.12, 1.16, -0.56], elbowL: [-0.5, 0.3, -0.7], wristL: [0, 1, 0], handR: [-0.44, 1.04, 0.5],
    elbowR: [-0.5, 0.3, 0.7], wristR: [0, 1, 0]
  })
  const n = gaits[0].dashTicks
  return [
    [0, pose(guard, { hipTurn: [0.3, -0.7, 0], hips: [-0.04, 0.8, 0] })], [n * 0.22, glide, "snap"],
    [n * 0.72, pose(glide, { footL: [0.3, 0.02, -0.04], footR: [-0.6, 0.18, 0.08], hips: [0.08, 0.82, 0] }), "line"],
    [n, guard]
  ]
})
const backdash = acted(build, () => {
  const hop = pose(guard, {
    hips: [-0.06, 0.96, 0], hipTurn: [0.35, -0.8, 0], spine: [0.2, -0.1, 0], head: [0, -0.35, 0],
    footL: [0.42, 0.16, -0.04], soleL: [0.95, 0, 0], kneeL: [1, 0.2, 0], footR: [0.14, 0.08, 0.08], soleR: [1, -0.2, 0],
    kneeR: [1, 0.3, 0.2],
    handL: [0.56, 1.34, -0.3], wristL: [0, 0.8, -0.5], handR: [0.46, 1.16, 0.36], elbowR: [-0.5, -0.5, 0.8],
    wristR: [0, 0.8, -0.5]
  })
  const n = gaits[0].backdashTicks
  return [
    [0, pose(guard, { hips: [0, 0.78, 0], hipTurn: [0.2, -0.7, 0] })], [n * 0.28, hop, "snap"],
    [n * 0.6, pose(hop, { footR: [-0.1, 0.03, 0.08], footL: [0.4, 0.12, -0.04] }), "line"],
    [n * 0.78, pose(guard, { hips: [-0.08, 0.76, 0], footR: [-0.26, 0, 0.1], footL: [0.3, 0.02, -0.04] })], [n, guard]
  ]
})

const shield = pose(guard, {
  hips: [-0.08, 0.86, 0], hipTurn: [0, -0.95, 0], spine: [0.1, -0.05, 0], head: [0.12, -0.38, 0.05],
  handL: [0.3, 1.54, -0.02], elbowL: [0.35, -1, -0.1], wristL: [0, 1.3, 0], handR: [0.2, 1.26, 0.14],
  elbowR: [-0.1, -0.7, 0.8], wristR: [0, 0.6, 0.9],
  soleL: [0.2, -0.15, 0], footR: [-0.24, 0, 0.1]
})
const lowShield = pose(low, {
  hips: [-0.12, 0.46, 0], hipTurn: [0.14, -0.95, 0], spine: [0.2, 0, 0], head: [0.12, -0.38, 0.05],
  handL: [0.32, 1.06, -0.02], elbowL: [0.35, -1, -0.1], wristL: [0, 1.3, 0], handR: [0.18, 0.84, 0.16],
  elbowR: [-0.2, -0.7, 0.8], wristR: [0, 0.6, 0.6]
})

const kneeling = pose(guard, {
  hips: [-0.06, 0.45, 0], hipTurn: [0.05, -0.6, 0], spine: [0.2, -0.12, 0], head: [0.44, -0.5, 0.08],
  footL: [0.3, 0, -0.06], soleL: [0, -0.1, 0], kneeL: [0.8, 0.9, -0.1], footR: [-0.46, 0, 0.12], soleR: [1.1, -0.1, 0],
  kneeR: [1, -0.9, 0.3],
  handL: [0.23, 0.76, -0.04], elbowL: [0.3, -0.5, -1], wristL: [0, 1.2, 0], handR: [0.15, 0.83, 0.25],
  elbowR: [0.3, -0.7, 1], wristR: [0, 1.2, 0.1]
})
/** The upper hand draws the gold along the crack while the other holds the wall together. */
const mend: Act = ({ t, left }) => {
  const pour = smooth(mending.parry * 0.5, mending.parry + 10, t)
  const tide = wave(t, 44) * pour
  const p = pose(kneeling, {
    hips: [kneeling.hips[0], kneeling.hips[1] + 0.006 * tide, 0], spine: [mix(0.04, 0.2, pour) + 0.02 * tide, -0.12, 0],
    head: [mix(0.1, 0.44, pour), -0.5, 0.08],
    handL: [mix(0.36, 0.23, pour), 0.76 - 0.02 * tide, -0.04],
    handR: [mix(0.3, 0.15, pour), mix(0.98, 0.83, pour) + 0.05 * tide, 0.25]
  })
  return left > 0 ? mixPose(guard, p, smooth(0, 1, left / mending.lower)) : p
}

const parry = acted(build, () => {
  const flick = pose(guard, {
    hips: [0.04, 0.95, 0], hipTurn: [-0.05, -0.95, 0], spine: [-0.08, -0.2, 0], head: [-0.05, -0.36, -0.06],
    handL: [0.6, 1.62, -0.24], elbowL: [0.3, -1, -0.2], wristL: [0, 1.2, 0.7], handR: [-0.46, 1.02, 0.36],
    elbowR: [-0.8, 0.1, 0.5], wristR: [0, 0.8, 0.5],
    footL: [0.16, 0, -0.03], soleL: [0.5, -0.1, 0], footR: [-0.12, 0, 0.08], soleR: [0.35, -0.6, 0]
  })
  return [[0, flick], [8, pose(flick, { handL: [0.64, 1.6, -0.3], hips: [0.05, 0.96, 0] }), "snap"], [24, guard]]
})

const struckHigh = pose(guard, {
  hips: [-0.02, 0.88, 0], hipTurn: [-0.3, -0.7, 0.05], spine: [-0.5, -0.15, 0], head: [-0.95, -0.34, 0.12],
  handL: [0.5, 1.6, -0.36], elbowL: [0, -0.8, -0.6], wristL: [0, 0, -0.6], handR: [0.1, 1.16, 0.6],
  elbowR: [-0.6, -0.4, 0.7], wristR: [0, 0, -0.6],
  footL: [0.32, 0.06, -0.04], soleL: [-0.35, -0.1, 0], footR: [-0.34, 0, 0.1], soleR: [0, -0.6, 0]
})
const hurtHigh = reeling(guard, struckHigh, pose(guard, {
  hips: [-0.12, 0.78, 0], hipTurn: [0.12, -0.7, 0], spine: [0.22, -0.1, 0], head: [0.3, -0.34, 0],
  handL: [0.36, 1.06, -0.22], handR: [-0.02, 1.0, 0.36],
  footL: [0.28, 0, -0.04], soleL: [0, -0.1, 0], footR: [-0.36, 0, 0.1]
}))
const hurtLow = reeling(guard, pose(guard, {
  hips: [-0.2, 0.74, 0], hipTurn: [0.55, -0.75, 0], spine: [0.6, -0.1, 0], head: [0.55, -0.38, 0.05],
  handL: [0.42, 0.74, -0.12], elbowL: [-0.3, -0.5, -0.8], wristL: [0, 0, -0.5], handR: [0.32, 0.66, 0.26],
  elbowR: [-0.4, -0.3, 0.8], wristR: [0, 0, -0.5],
  footL: [0.26, 0, -0.04], soleL: [0, -0.1, 0], footR: [-0.26, 0.02, 0.1], soleR: [0.5, -0.5, 0]
}), pose(guard, {
  hips: [-0.14, 0.76, 0], hipTurn: [0.3, -0.7, 0], spine: [0.35, -0.1, 0], head: [0.2, -0.34, 0],
  handL: [0.36, 0.98, -0.16], handR: [0.1, 0.9, 0.3],
  footR: [-0.3, 0, 0.1], soleL: [0, -0.1, 0]
}))
/** Knocked off balance: two stumbling steps back while the arms look for something to hold. */
const stagger = spread(build, 20, () => [
  [0, pose(guard, {
    hips: [-0.1, 0.84, 0], hipTurn: [-0.35, -0.5, -0.1], spine: [-0.35, 0, -0.1], head: [-0.5, -0.34, -0.2],
    handL: [0.34, 1.78, -0.4], elbowL: [0, -0.6, -0.8], handR: [-0.5, 1.5, 0.5], elbowR: [-0.5, -0.4, 0.8],
    footL: [0.3, 0.14, -0.04], soleL: [-0.4, 0, 0], footR: [-0.32, 0, 0.1]
  })],
  [0.3, pose(guard, {
    hips: [-0.16, 0.8, 0.02], hipTurn: [0.1, -0.9, 0.12], spine: [0.1, -0.1, 0.15], head: [0.1, -0.42, 0.25],
    handL: [0.3, 1.0, -0.56], elbowL: [-0.4, 0, -0.8], handR: [-0.3, 1.2, 0.56], footL: [-0.02, 0, -0.06],
    soleL: [0.2, 0, 0], footR: [-0.42, 0.1, 0.12]
  })],
  [0.62, pose(guard, {
    hips: [-0.1, 0.74, 0], hipTurn: [0.25, -0.65, -0.08], spine: [0.35, 0, -0.1], head: [0.5, -0.34, -0.15],
    handL: [0.34, 0.7, -0.2], handR: [0.06, 0.66, 0.36], elbowR: [-0.8, 0, 0.6], footL: [0.22, 0, -0.05],
    footR: [-0.36, 0, 0.1]
  })],
  [1, guard]
])

const blown = pose(guard, {
  hips: [0, 0.95, 0], pivot: [0, 0.95, 0], hipTurn: [-0.35, -0.7, 0], spine: [-0.5, -0.1, 0], head: [-0.7, -0.4, 0.1],
  handL: [0.42, 1.7, -0.44], elbowL: [0.2, -0.6, -0.7], wristL: [0, 0, -0.6], handR: [0.2, 1.56, 0.5],
  elbowR: [-0.1, -0.6, 0.8], wristR: [0, 0, -0.6],
  footL: [0.42, 0.3, -0.06], soleL: [0.7, 0, 0], kneeL: [1, 0.4, 0], footR: [0.1, 0.12, 0.1], soleR: [0.9, 0, 0],
  kneeR: [1, 0.2, 0.3]
})
const flat = 0.11
/** On the back: what was ahead is now up, and what was up now points away from the opponent. */
const lying = carry(pose(guard, {
  whirl: [Math.PI / 2, 0, 0], pivot: [0, 0.9, 0], hips: [0, 0.9, 0], hipTurn: [0.04, -0.45, 0], spine: [0.05, 0.12, 0],
  head: [-0.1, -0.7, 0],
  handL: [-0.04, 1.62, -0.52], elbowL: [0.4, -0.2, -0.8], wristL: [0, 0, -0.3], handR: [-0.02, 1.02, 0.48],
  elbowR: [0.5, -0.2, 0.8], wristR: [0, 0, -0.3],
  footL: [0.02, 0.32, -0.08], soleL: [0.2, 0, 0], kneeL: [1, 0, -0.1], footR: [-0.02, 0.04, 0.12],
  soleR: [0.7, -0.4, 0], kneeR: [0.7, 0, 0.7]
}), 0, flat - 0.9)
const down = acted(build, () => [
  [0, pose(lying, {
    footL: [0.44, -0.42, -0.08], footR: [0.36, -0.6, 0.12], hipTurn: [0.3, -0.45, 0], handL: [0.3, 0.86, -0.4],
    handR: [0.26, 0.2, 0.4]
  })],
  [5, pose(lying, { hips: [0.07, flat, 0], hipTurn: [-0.2, -0.45, 0], spine: [-0.2, 0.1, 0] }), "snap"], [12, lying]
], 0)
/** Rolls back onto the shoulders, kicks both legs up and lands on her feet. */
const wake = spread(build, wakeTicks, () => [
  [0, lying],
  [0.3, carry(pose(lying, {
    whirl: [2.2, 0, 0], hips: [0.02, flat, 0], spine: [0.5, 0, 0], head: [0.5, -0.6, 0], footL: [0.42, 0.24, -0.06],
    kneeL: [0.6, 1, 0], footR: [0.36, 0.16, 0.08], kneeR: [0.6, 1, 0.2],
    handL: [0.05, 0.76, -0.26], elbowL: [1, 0.2, -0.5], handR: [0.05, 0.76, 0.26], elbowR: [1, 0.2, 0.5]
  }), 0, 0.2)],
  [0.52, pose(guard, {
    whirl: [0.9, 0, 0], pivot: [0, 0.75, 0], hips: [0, 0.75, 0], hipTurn: [-0.4, -0.6, 0], spine: [-0.4, 0, 0],
    head: [0, -0.4, 0], footL: [0.3, -0.02, -0.06], footR: [0.2, -0.06, 0.08],
    soleL: [0.9, 0, 0], soleR: [0.9, 0, 0], handL: [-0.3, 1.5, -0.4], handR: [-0.36, 1.4, 0.4]
  }), "flow"],
  [0.74, pose(low, {
    hips: [0, 0.54, 0], hipTurn: [0.35, -0.7, 0], spine: [0.3, 0, 0], handL: [0.4, 1.0, -0.4], handR: [0.1, 0.9, 0.46],
    elbowR: [-0.6, -0.2, 0.8]
  }), "flow"],
  [1, guard]
])

/** Lifted off her feet and tipped back, with nothing under her any more. */
const held = acted(build, () => [
  [0, pose(guard, {
    hips: [0, 0.92, 0], pivot: [0, 0.95, 0], hipTurn: [-0.1, -0.7, 0], spine: [-0.2, -0.1, 0], head: [-0.3, -0.4, 0.1],
    handL: [0.4, 1.36, -0.24], handR: [0.36, 1.24, 0.24], elbowR: [-0.4, -0.7, 0.7], wristR: [0, 0, 0],
    footL: [0.14, 0, -0.04], footR: [-0.1, 0, 0.08], soleR: [0.5, -0.5, 0]
  })],
  [8, pose(blown, {
    whirl: [0.3, 0, 0], footL: [0.12, 0.02, -0.05], footR: [-0.12, 0, 0.09], soleL: [1.1, 0, 0], soleR: [1.1, 0, 0],
    handL: [0.4, 1.5, -0.4], handR: [0.2, 1.3, 0.5]
  })],
  [16, pose(blown, { whirl: [0.8, 0, 0], footL: [0.3, 0.1, -0.06], footR: [0.02, 0.06, 0.1] }), "hit"]
])

/** On one leg, wings open: the pose everything about her comes back to. */
export const craneSpread = pose(guard, {
  hips: [0, 0.95, 0], hipTurn: [-0.02, -0.6, 0], spine: [-0.08, -0.1, 0], head: [-0.04, -0.45, 0.04],
  footL: [0.16, 0.46, 0], soleL: [1.1, -0.2, 0], kneeL: [1, 0.7, -0.1], footR: [0.02, 0, 0.04], soleR: [0.1, -0.6, 0],
  kneeR: [1, 0, 0.3],
  handL: [0.42, 1.72, -0.5], elbowL: [0.1, -0.8, -0.6], wristL: [0, 1.2, -0.7], handR: [-0.5, 1.66, 0.46],
  elbowR: [-0.3, -0.8, 0.6], wristR: [0, 1.2, -0.7]
})
const folded = pose(guard, {
  hips: [0, 0.94, 0], hipTurn: [0.02, -0.55, 0], spine: [-0.04, -0.05, 0], head: [0.24, -0.45, 0],
  handL: [-0.12, 0.98, -0.06], elbowL: [-0.5, 0, -0.9], wristL: [0, 0.6, 0.3], handR: [-0.16, 1.04, 0],
  elbowR: [-0.5, 0, 0.9], wristR: [0, 0.6, 0.3],
  footL: [0.06, 0, -0.05], soleL: [0, -0.2, 0], footR: [-0.04, 0, 0.05], soleR: [0, -0.5, 0]
})
const wading: Gait = { ...pace, cycle: 0.84, duty: 0.6, lift: 0.3, bob: 0.02, sway: 0.03, twist: 0.06, landing: 0.5 }
const unfold = acted(build, () => {
  const from = entrance.to + 6
  const at = (u: number) => mix(from, phaseTicks.enter, u)
  return [
    [from, folded],
    [at(0.14), pose(folded, {
      hips: [0, 0.86, 0], hipTurn: [0.2, -0.6, 0], spine: [0.2, 0, 0], handL: [0.2, 0.86, -0.1],
      elbowL: [-0.4, -0.2, -0.9], handR: [0.1, 0.84, 0.2], elbowR: [-0.4, -0.2, 0.9]
    })],
    [at(0.42), craneSpread, "snap", true],
    [at(0.7), pose(craneSpread, { hips: [0, 0.96, 0], handL: [0.44, 1.76, -0.5], handR: [-0.52, 1.7, 0.46] })],
    [at(1), guard, "soft", true]
  ]
}, 0.6)
/** Wades in with the hands behind the back, one long leg at a time, then opens like a bird about to fly. */
const enter: Act = cue => {
  const { t } = cue
  const { from, to, distance } = entrance
  if (t >= to + 6) return unfold(cue)
  const step = stride(folded, wading, clamp(t - from, 0, to - from) * distance / (to - from) + 0.1)
  return mixPose(folded, step, smooth(from - 12, from + 4, t) * (1 - smooth(to - 6, to + 6, t)))
}

const triumph = acted(build, () => {
  const veil = pose(craneSpread, {
    whirl: [0, spun, 0], hips: [0, 0.94, 0], head: [0.12, -0.7, 0.14], handR: [0.26, 1.6, 0.2], elbowR: [-0.1, -1, 0.5],
    wristR: [0, 1.4, 0.2],
    handL: [0.6, 1.24, -0.5], elbowL: [0.2, -0.8, -0.6], wristL: [0, 1.2, 0.5]
  })
  return [
    [0, guard],
    [16, pose(guard, {
      hips: [0, 0.8, 0], hipTurn: [0.15, -0.9, 0], handL: [0.1, 1.0, -0.2], handR: [0.1, 1.0, 0.3],
      footR: [-0.04, 0, 0.06], footL: [0.12, 0, -0.04]
    })],
    [26, pose(craneSpread, { whirl: [0, -0.4, 0] }), "flow", true],
    [62, pose(craneSpread, { whirl: [0, spun, 0], hips: [0, 0.98, 0] }), "snap"],
    [82, veil], [104, pose(veil, { handR: [0.06, 1.74, 0.3], head: [-0.04, -0.72, 0.1] })],
    [130, pose(craneSpread, {
      whirl: [0, spun, 0], head: [0, -0.65, 0.06], handL: [0.44, 1.5, -0.44], handR: [-0.52, 1.5, 0.44],
      footL: [0.14, 0.4, 0]
    })]
  ]
}, 0.5)
/** Turns once with open wings, comes to rest on one leg and draws a hand across the mask. */
const victory: Act = cue => breathing(triumph(cue), cue.t, { period: 150, size: 1.2 * smooth(100, 150, cue.t) })

export const sagiStances: Stances = {
  enter, idle: ({ t }) => breathing(guard, t, breath), walk, crouch, jump: jumping(0, guard, leap), land, dash,
  backdash,
  block: guarding(shield, 1), crouchBlock: guarding(lowShield, 1), mend, parry, hurtHigh, hurtLow, stagger,
  launched: tumbling(blown, flat), down, wake, held,
  // Bent back like a bow, for the moment before the pieces let go.
  broken: () => pose(struckHigh, {
    hips: [-0.04, 0.92, 0], spine: [-0.62, -0.1, 0], head: [-1.05, -0.4, 0.1], footL: [0.36, 0.22, -0.05]
  }),
  whole: ({ t }) => mixPose(craneSpread, guard, smooth(phaseTicks.whole - 40, phaseTicks.whole - 6, t)), victory
}
