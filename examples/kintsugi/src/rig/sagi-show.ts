import { moves, throwing } from "../fight/moves.ts"
import { clip, performed, pose, type Act } from "./acts.ts"
import { grip } from "./clinch.ts"
import { craneSpread, sagiGuard as guard } from "./sagi-stances.ts"
import { sagiBuild as build } from "./sagi.ts"
import type { Pose } from "./skeleton.ts"
import { sample } from "./timeline.ts"

const reach = performed(build, 0, "grab", at => {
  const out = pose(guard, {
    hips: [0.1, 0.86, 0], hipTurn: [0.14, -0.35, 0], spine: [0.1, 0.05, 0], handL: [0.74, 1.4, -0.16],
    elbowL: [-0.1, -0.8, -0.6], wristL: [0, 0, 0],
    handR: [0.76, 1.24, 0.2], elbowR: [-0.2, -0.8, 0.7], wristR: [0, 0, 0], footL: [0.36, 0, -0.04],
    soleL: [0, -0.1, 0], footR: [-0.3, 0, 0.1], soleR: [0.5, -0.5, 0]
  })
  return [
    [0, guard],
    [at.wind(0.4), pose(guard, { hips: [-0.04, 0.88, 0], handL: [0.3, 1.4, -0.3], handR: [0.1, 1.2, 0.4] })],
    [at.wind(1), out, "hit"],
    // Closes on nothing and has to find her balance.
    [at.hold(1), pose(out, { hips: [0.16, 0.84, 0], handL: [0.7, 1.32, 0], handR: [0.72, 1.24, 0.1] }), "snap"],
    [at.rest(0.35), pose(out, {
      hips: [0.2, 0.84, 0], hipTurn: [0.35, -0.3, 0], handL: [0.56, 1.1, -0.1], handR: [0.5, 1.0, 0.24],
      footR: [-0.2, 0.04, 0.1]
    })],
    [at.rest(1), guard]
  ]
})
const lift = clip([
  [0, pose(guard, {
    hips: [0.06, 0.86, 0], hipTurn: [0.12, -0.45, 0], footL: [0.3, 0, -0.04], soleL: [0, -0.1, 0],
    footR: [-0.24, 0, 0.1]
  })],
  [5, pose(guard, {
    hips: [0.1, 0.72, 0], hipTurn: [0.1, -0.5, 0], spine: [-0.05, 0, 0], footL: [0.3, 0, -0.04], soleL: [0, -0.1, 0],
    footR: [-0.2, 0, 0.1]
  })],
  [13, pose(guard, {
    hips: [0.12, 1.0, 0], hipTurn: [-0.15, -0.5, 0], spine: [-0.15, 0, 0], head: [-0.4, -0.35, 0],
    footL: [0.18, 0, -0.03], soleL: [0.8, -0.1, 0],
    footR: [-0.3, 0.16, 0.1], soleR: [1.2, -0.2, 0], handL: [0.5, 1.74, -0.16], handR: [0.5, 1.6, 0.18]
  })],
  [throwing.hold + 1, pose(guard, {
    hips: [0.3, 0.74, 0], hipTurn: [0.4, -0.25, 0], spine: [0.3, 0.1, 0], head: [0, -0.35, 0], footL: [0.56, 0, -0.05],
    soleL: [0, -0.05, 0], footR: [-0.46, 0, 0.12], soleR: [0.8, -0.3, 0],
    handL: [1.0, 1.0, -0.2], elbowL: [0, -0.3, -0.9], wristL: [0, 0.8, 0.5], handR: [0.98, 0.84, 0.24],
    elbowR: [0, -0.3, 0.9], wristR: [0, 0.8, 0.5]
  }), "hit", true],
  [throwing.hold + 4, pose(guard, {
    hips: [0.32, 0.72, 0], hipTurn: [0.3, -0.4, 0], spine: [0.2, 0, 0], footL: [0.56, 0, -0.05], soleL: [0, -0.05, 0],
    footR: [-0.46, 0, 0.12], soleR: [0.8, -0.3, 0],
    handL: [0.8, 1.2, -0.5], elbowL: [0, -0.3, -0.9], handR: [0.3, 0.8, 0.6], elbowR: [-0.4, 0, 0.9]
  }), "snap"],
  [moves[0].grab.recovery, guard]
])
/** Lifts like a dancer lifts a partner, up onto the toes, and casts the weight away. */
const grab: Act = cue => {
  if (cue.fighter.contact !== "hit") return reach(cue)
  const k = cue.t - moves[0].grab.startup - moves[0].grab.active
  return grip(sample(build, lift, k), cue, k, { height: 1.22, wide: 0.14, deep: 0.1 })
}

const whole = (p: Pose): Pose => pose(p, { whirl: [0, -2 * Math.PI, 0] })
/** The dance of a thousand cranes: seven cuts, each a pose of its own. */
const art = performed(build, 0, "art", at => {
  const flash = pose(guard, {
    hips: [-0.04, 0.9, 0], hipTurn: [0, -0.85, 0], head: [0.14, -0.5, 0.1], handR: [0.2, 1.46, 0.2],
    elbowR: [0.3, -0.9, 0.5], wristR: [0, 1.5, 0],
    handL: [-0.02, 1.1, -0.1], elbowL: [-0.5, -0.4, -0.8], wristL: [0, 1.2, 0.8]
  })
  const wings = pose(guard, {
    hips: [-0.12, 0.7, 0], hipTurn: [0.35, -0.8, 0], spine: [0.15, -0.1, 0], head: [-0.1, -0.4, 0],
    footL: [0.18, 0, -0.04], footR: [-0.3, 0, 0.1], soleR: [0.6, -0.5, 0],
    handL: [-0.36, 1.3, -0.52], elbowL: [-0.6, 0.2, -0.6], wristL: [0, 1, 0.4], handR: [-0.62, 1.2, 0.42],
    elbowR: [-0.6, 0.2, 0.6], wristR: [0, 1, 0.4]
  })
  const thrust = pose(guard, {
    hips: [0.3, 0.74, 0], hipTurn: [0.3, -0.5, 0], spine: [0.12, 0, 0], head: [-0.05, -0.35, 0], footL: [0.6, 0, -0.05],
    soleL: [0, -0.05, 0], footR: [-0.5, 0, 0.1], soleR: [0.75, -0.3, 0],
    handL: [1.2, 1.4, -0.1], elbowL: [0, -0.7, -0.7], wristL: [0, 0.6, 0], handR: [1.18, 1.26, 0.1],
    elbowR: [0, -0.7, 0.7], wristR: [0, 0.6, 0]
  })
  const upward = pose(guard, {
    hips: [0.2, 0.97, 0], hipTurn: [-0.2, -0.2, 0], spine: [-0.15, 0.25, 0], head: [-0.4, -0.35, 0],
    footL: [0.3, 0, -0.04], soleL: [0.6, -0.1, 0], footR: [-0.26, 0.05, 0.1], soleR: [1.1, -0.2, 0],
    handR: [0.68, 1.96, 0.08], elbowR: [0.4, -0.7, 0.6], wristR: [0, 0.4, 0], handL: [-0.46, 0.96, -0.3],
    elbowL: [-0.6, 0, -0.6], wristL: [0, 0.8, 0.4]
  })
  const crescent = pose(guard, {
    hips: [0.06, 0.94, 0], hipTurn: [-0.45, -1.1, -0.1], spine: [-0.15, -0.2, 0], head: [0.15, -0.35, 0],
    footR: [-0.04, 0, 0.06], soleR: [0.3, -0.5, 0],
    footL: [1.0, 1.5, 0.02], soleL: [-0.6, 0, 0], kneeL: [0.3, 1, -0.2], handL: [-0.1, 1.86, -0.4],
    elbowL: [-0.5, 0, -0.7], handR: [-0.72, 1.36, 0.3], elbowR: [-0.4, -0.5, 0.6]
  })
  // Stands with her back to the enemy: the long line of the leg arrives there.
  const arabesque = pose(guard, {
    whirl: [0, -Math.PI, 0], pivot: [0, 0.9, 0], hips: [-0.06, 0.94, 0], hipTurn: [0.75, 0.5, 0],
    spine: [-0.35, 0.1, 0], head: [-0.1, 0.5, 0],
    footL: [0, 0, 0], soleL: [0.35, 0.4, 0], footR: [-1.1, 1.14, 0.0], soleR: [2.2, 0, 0], kneeR: [0.2, -1, -0.4],
    handL: [0.72, 1.5, 0.12], elbowL: [0.2, -0.8, 0.3], wristL: [0, 0.8, -0.3], handR: [0.2, 1.72, -0.52],
    elbowR: [-0.2, -0.6, -0.8], wristR: [0, 0.8, -0.3]
  })
  const knee = whole(pose(guard, {
    hips: [0.16, 1.0, 0], hipTurn: [-0.1, -0.6, 0], spine: [-0.15, -0.1, 0], head: [-0.3, -0.35, 0],
    footL: [0.02, 0, -0.04], soleL: [0.8, -0.2, 0],
    footR: [0.42, 0.62, 0.08], soleR: [0.9, 0, 0], kneeR: [0.8, 1, 0], handL: [0.72, 1.72, -0.1],
    elbowL: [0.3, -0.8, -0.4], wristL: [0, -1.4, 1],
    handR: [-0.4, 1.0, 0.4], elbowR: [-0.7, 0, 0.6]
  }))
  const scythe = whole(pose(guard, {
    hips: [0.24, 0.56, 0], hipTurn: [0.3, -0.2, 0.1], spine: [0.15, 0.3, 0], head: [0, -0.4, 0],
    footL: [0.62, 0, -0.06], soleL: [0, 0, 0], kneeL: [0.8, 0.6, -0.1],
    footR: [-0.7, 0, 0.14], soleR: [0.5, -0.5, 0], handR: [1.14, 0.94, 0.1], elbowR: [0.1, -0.2, 0.9],
    wristR: [0, 1.5, 0], handL: [-0.5, 1.24, -0.5], elbowL: [-0.4, 0.2, -0.7]
  }))
  const heaven = whole(pose(guard, {
    hips: [0.06, 1.0, 0], hipTurn: [-0.45, -0.65, 0.05], spine: [-0.1, -0.15, 0], head: [0.05, -0.4, 0],
    footL: [0.02, 0, -0.04], soleL: [0.55, -0.6, 0],
    footR: [0.46, 2.0, 0.06], soleR: [-1.1, 0, 0], kneeR: [-0.3, 0.6, 0.3], handL: [0.3, 1.1, -0.66],
    elbowL: [0, -0.6, -0.7], wristL: [0, 1.2, 0.6],
    handR: [-0.6, 0.96, 0.4], elbowR: [-0.4, -0.5, 0.6], wristR: [0, 1.2, 0.6]
  }))
  const chamber = pose(crescent, {
    footL: [0.3, 0.6, 0], hipTurn: [0, -0.8, 0], kneeL: [0.8, 1, 0], hips: [0.1, 0.92, 0]
  })
  const gather = whole(pose(guard, {
    hips: [0.1, 0.84, 0], footR: [0.1, 0.3, 0.1], kneeR: [1, 0.6, 0.1], hipTurn: [0.2, -0.7, 0],
    footL: [0.06, 0, -0.04], handL: [0.4, 1.2, -0.2], handR: [0.1, 1.2, 0.3]
  }))
  return [
    [0, flash], [at.wind(0.62), wings, "soft", true], [at.hit(0), thrust, "hit"],
    [at.hit(0.5), pose(thrust, {
      hips: [0.16, 0.62, 0], handR: [-0.1, 0.6, 0.4], handL: [0.8, 1.3, -0.2], footR: [-0.36, 0, 0.1]
    })],
    [at.hit(1), upward, "hit", true],
    [at.hit(1.45), chamber], [at.hit(2), crescent, "hit"],
    [at.hit(2.4), pose(chamber, { whirl: [0, -0.9, 0], footL: [0.06, 0.1, 0] })], [at.hit(3), arabesque, "hit"],
    [at.hit(3.25), pose(arabesque, { whirl: [0, -Math.PI - 0.12, 0] }), "line"],
    [at.hit(4), knee, "hit"],
    [at.hit(4.4), pose(knee, { hips: [0.12, 0.8, 0], handR: [-0.56, 1.3, 0.3], footR: [-0.2, 0.2, 0.1] })],
    [at.hit(5), scythe, "hit", true], [at.hit(5.45), gather], [at.hit(6), heaven, "hit"],
    [at.hold(1), pose(heaven, { hips: [0.05, 1.01, 0] })],
    [at.rest(0.3), whole(pose(craneSpread, {
      footL: [0.04, 0, -0.04], soleL: [0.2, -0.5, 0], footR: [0.24, 0.5, 0.08], soleR: [1.1, -0.1, 0],
      kneeR: [1, 0.7, 0.2]
    })), "soft"],
    [at.rest(0.6), whole(pose(craneSpread, {
      hips: [0, 0.94, 0], footL: [0.04, 0, -0.04], soleL: [0.2, -0.5, 0], footR: [0.22, 0.46, 0.08],
      soleR: [1.1, -0.1, 0], kneeR: [1, 0.7, 0.2], head: [0.2, -0.45, 0.05]
    }))],
    [at.rest(1), whole(guard), "soft", true]
  ]
})

export const sagiShow = { grab, art }
