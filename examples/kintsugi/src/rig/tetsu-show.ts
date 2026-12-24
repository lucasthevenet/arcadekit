import { moves, throwing } from "../fight/moves.ts"
import { clip, performed, pose, type Act } from "./acts.ts"
import { grip } from "./clinch.ts"
import { guardian, tetsuGuard as guard } from "./tetsu-stances.ts"
import { tetsuBuild as build } from "./tetsu.ts"
import { sample } from "./timeline.ts"

const reach = performed(build, 1, "grab", at => {
  const wide = pose(guard, {
    hips: [-0.08, 0.72, 0], hipTurn: [0.1, -0.65, 0], spine: [0.05, 0, 0], handL: [0.5, 1.4, -0.74],
    elbowL: [-0.2, -0.4, -1], handR: [0.1, 1.36, 0.84], elbowR: [-0.4, -0.3, 1]
  })
  const clap = pose(guard, {
    hips: [0.18, 0.7, 0], hipTurn: [0.4, -0.35, 0], spine: [0.3, 0.05, 0], head: [0, -0.38, 0],
    handL: [0.86, 1.3, -0.2], elbowL: [0, -0.2, -1], wristL: [0, 0.4, -0.4],
    handR: [0.86, 1.18, 0.24], elbowR: [0, -0.2, 1], wristR: [0, 0.4, -0.4], footL: [0.48, 0, -0.18],
    footR: [-0.42, 0, 0.18], soleR: [0.4, -0.7, 0]
  })
  return [
    [0, guard], [at.wind(0.5), wide], [at.wind(1), clap, "hit"],
    [at.hold(1), pose(clap, { handL: [0.76, 1.2, -0.04], handR: [0.74, 1.12, 0.1], hips: [0.22, 0.68, 0] }), "snap"],
    [at.rest(0.4), pose(clap, {
      hips: [0.16, 0.66, 0], hipTurn: [0.5, -0.4, 0], handL: [0.7, 0.8, -0.2], handR: [0.6, 0.74, 0.3]
    })],
    [at.rest(1), guard]
  ]
})
const hoist = clip([
  [0, pose(guard, { hips: [0.1, 0.72, 0], hipTurn: [0.35, -0.45, 0], footL: [0.42, 0, -0.18] })],
  [4, pose(guard, { hips: [0.08, 0.58, 0], hipTurn: [0.4, -0.5, 0], spine: [0.2, 0, 0], footL: [0.42, 0, -0.18] })],
  [12, pose(guard, {
    hips: [0.06, 0.9, 0], hipTurn: [-0.2, -0.5, 0], spine: [-0.25, 0, 0], head: [-0.4, -0.42, 0],
    footL: [0.4, 0, -0.18], footR: [-0.34, 0, 0.18]
  })],
  [14, pose(guard, {
    hips: [0.04, 0.92, 0], hipTurn: [-0.25, -0.5, 0], spine: [-0.3, 0, 0], head: [-0.4, -0.42, 0],
    footL: [0.4, 0, -0.18], footR: [-0.34, 0, 0.18]
  }), "line"],
  [throwing.hold + 1, pose(guard, {
    hips: [0.24, 0.52, 0], hipTurn: [0.75, -0.4, 0], spine: [0.5, 0, 0], head: [-0.1, -0.4, 0], footL: [0.52, 0, -0.2],
    footR: [-0.44, 0, 0.2], soleR: [0.5, -0.7, 0],
    handL: [1.04, 0.4, -0.22], elbowL: [0, 0.1, -1], wristL: [0, -1.4, 1], handR: [1.0, 0.36, 0.26],
    elbowR: [0, 0.1, 1], wristR: [0, -1.4, 1]
  }), "hit", true],
  [throwing.hold + 7, pose(guard, {
    hips: [0.22, 0.52, 0], hipTurn: [0.7, -0.45, 0], spine: [0.45, 0, 0], footL: [0.52, 0, -0.2],
    footR: [-0.44, 0, 0.2], soleR: [0.5, -0.7, 0],
    handL: [0.9, 0.44, -0.3], elbowL: [0, 0.1, -1], handR: [0.84, 0.4, 0.34], elbowR: [0, 0.1, 1]
  })],
  [moves[1].grab.recovery, guard]
])
/** Hoists the enemy like a sack of rice and throws it down with the whole back. */
const grab: Act = cue => {
  if (cue.fighter.contact !== "hit") return reach(cue)
  const k = cue.t - moves[1].grab.startup - moves[1].grab.active
  return grip(sample(build, hoist, k), cue, k, { height: 1.18, wide: 0.2, deep: 0.08 })
}

/** The temple bell: a stamp, then three blows, each louder than the last. */
const art = performed(build, 1, "art", at => {
  const lifted = pose(guard, {
    hips: [0.08, 0.88, -0.1], hipTurn: [0.3, -0.85, -0.3], spine: [0.1, 0, -0.1], head: [0, -0.5, -0.1],
    footL: [0.08, 0, -0.16], footR: [-0.74, 0.92, 0.32], soleR: [0.5, -1, -0.3], kneeR: [-0.2, 1, 0.5],
    handL: [0.7, 1.3, -0.6], handR: [-0.5, 1.4, 0.7], elbowR: [-0.6, -0.4, 0.8]
  })
  const stamped = pose(guard, {
    hips: [-0.16, 0.54, 0], hipTurn: [0.3, -1.3, 0], spine: [0.25, -0.35, 0], footL: [0.3, 0, -0.18],
    footR: [-0.42, 0, 0.2], handR: [-0.6, 0.94, 0.44], elbowR: [-1, 0.3, 0.4], wristR: [0, -1.4, 0.9],
    handL: [0.8, 1.1, -0.24]
  })
  const thrust = pose(guard, {
    hips: [0.34, 0.62, 0], hipTurn: [0.4, 0, 0], spine: [0.25, 0.5, 0], head: [-0.05, -0.32, 0], handR: [1.6, 1.34, 0],
    elbowR: [0, -0.3, 1], wristR: [0, -1.5, 1.25],
    handL: [-0.3, 1.2, -0.7], elbowL: [-0.7, 0.2, -0.8], footL: [0.68, 0, -0.2], footR: [-0.62, 0, 0.2],
    soleR: [0.4, -0.6, 0], kneeR: [1, 0.2, 0.4]
  })
  const cocked = pose(guard, {
    hips: [0.1, 0.7, 0], hipTurn: [0.1, -0.1, 0.1], spine: [0, 0.5, 0], head: [0.05, -0.4, 0],
    handL: [-0.24, 1.6, -0.76], elbowL: [-0.6, -0.2, -0.8], openL: false, handR: [0.6, 1.0, 0.44], openR: false,
    footL: [0.5, 0, -0.2], footR: [-0.46, 0, 0.2]
  })
  const hook = pose(guard, {
    hips: [0.3, 0.68, 0], hipTurn: [0.3, -1.35, -0.1], spine: [0.15, -0.5, 0], head: [0, -0.42, 0],
    handL: [1.2, 1.16, 0.12], elbowL: [0.2, 0.3, -1], wristL: [0, 1.4, 0], openL: false,
    handR: [-0.5, 1.54, 0.56], elbowR: [-0.8, -0.2, 0.7], openR: false, footL: [0.56, 0, -0.16], footR: [-0.5, 0, 0.2],
    soleR: [0.5, -0.8, 0]
  })
  const both = (x: number, y: number) => ({
    handL: [x, y, -0.06] as const, elbowL: [0.4, -0.1, -1] as const, wristL: [0, 0.3, 0] as const,
    handR: [x - 0.02, y - 0.02, 0.08] as const, elbowR: [0.4, -0.1, 1] as const, wristR: [0, 0.3, 0] as const,
    openL: false, openR: false
  })
  const toll = pose(guard, both(-0.2, 2.3), {
    hips: [0.06, 1.12, 0], hipTurn: [-0.25, -0.55, 0], spine: [-0.45, 0, 0], head: [-0.1, -0.42, 0],
    footL: [0.22, 0.34, -0.2], soleL: [0.5, -0.1, 0], footR: [-0.36, 0.26, 0.2], soleR: [1, -0.4, 0]
  })
  const crash = pose(guard, both(1.0, 0.5), {
    hips: [0.24, 0.5, 0], hipTurn: [0.7, -0.4, 0], spine: [0.55, 0, 0], head: [-0.15, -0.4, 0], footL: [0.62, 0, -0.24],
    kneeL: [0.8, 0.8, -0.5], footR: [-0.5, 0, 0.24], soleR: [0.6, -0.7, 0]
  })
  return [
    [0, pose(guardian, { head: [0.05, -0.6, 0.08] })], [at.wind(0.45), lifted],
    [at.wind(0.58), pose(lifted, { footR: [-0.74, 1.0, 0.32] }), "line"], [at.wind(0.78), stamped, "hit"],
    [at.hit(0), thrust, "hit"], [at.hit(0.35), pose(thrust, { hips: [0.38, 0.6, 0] }), "snap"], [at.hit(0.72), cocked],
    [at.hit(1), hook, "hit", true], [at.hit(1.25), pose(hook, { hipTurn: [0.32, -1.5, -0.1] }), "snap"],
    [at.hit(1.68), toll, "soft", true], [at.hit(2), crash, "hit", true],
    [at.hold(1), pose(crash, both(0.98, 0.22), { hips: [0.23, 0.47, 0] }), "snap"],
    [at.rest(0.3), pose(crash, both(0.9, 0.26), { hips: [0.2, 0.5, 0] })],
    [at.rest(0.62), pose(guardian, { hips: [0.02, 0.76, 0] }), "soft", true], [at.rest(0.76), guardian],
    [at.rest(1), guard, "soft", true]
  ]
})

export const tetsuShow = { grab, art }
