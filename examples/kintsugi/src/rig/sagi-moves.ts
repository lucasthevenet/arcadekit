import type { MoveId } from "../fight/moves.ts"
import { performed, pose, type Act, type Beat, type Beats } from "./acts.ts"
import { sagiGuard as guard } from "./sagi-stances.ts"
import { sagiBuild } from "./sagi.ts"
import type { Pose } from "./skeleton.ts"

const act = (id: MoveId, make: (at: Beats) => readonly Beat[]): Act => performed(sagiBuild, 0, id, make)

const jab = act("jab", at => {
  const coil = pose(guard, {
    hips: [-0.03, 0.89, 0], hipTurn: [0.02, -0.6, 0], handL: [0.24, 1.34, -0.1], elbowL: [-0.4, -1, -0.3],
    handR: [-0.05, 1.42, 0.24]
  })
  const hit = pose(guard, {
    hips: [0.13, 0.88, 0], hipTurn: [0.1, -1.15, 0], spine: [0.1, -0.3, 0], head: [0.02, -0.3, 0.05],
    handL: [1.0, 1.4, -0.03], elbowL: [0, -1, -0.2], wristL: [0, 0, 0],
    handR: [-0.42, 1.36, 0.16], elbowR: [-0.4, -0.7, 0.6], wristR: [0.2, 0, -0.5],
    footL: [0.42, 0, -0.03], soleL: [0, -0.1, 0], footR: [-0.34, 0, 0.06], soleR: [0.55, -0.5, 0]
  })
  return [
    [0, guard], [at.wind(0.45), coil], [at.wind(1), hit, "hit"],
    [at.hold(1), pose(hit, { handL: [1.02, 1.42, -0.03], hips: [0.15, 0.87, 0] }), "snap"],
    [at.rest(0.4), pose(guard, { handL: [0.42, 1.42, -0.1], hips: [0.05, 0.89, 0], footL: [0.36, 0.03, -0.03] })],
    [at.rest(1), guard]
  ]
})

const cross = act("cross", at => {
  const coil = pose(guard, {
    hips: [-0.05, 0.86, 0], hipTurn: [0.02, -1.15, 0], spine: [0.02, -0.25, 0], handR: [-0.34, 1.4, 0.3],
    elbowR: [-1, 0.1, 0.4],
    handL: [0.52, 1.36, -0.12]
  })
  const hit = pose(guard, {
    hips: [0.2, 0.8, 0], hipTurn: [0.16, -0.2, 0], spine: [0.14, 0.42, 0], head: [0.05, -0.2, 0],
    handR: [1.1, 1.36, 0.02], elbowR: [0, -0.8, 0.6], wristR: [0, 0.1, 0],
    handL: [0.06, 1.12, -0.12], elbowL: [-1, -0.2, -0.5], wristL: [0.3, 0, 0.2],
    footL: [0.5, 0, -0.04], soleL: [0, -0.1, 0], kneeL: [1, 0.1, 0], footR: [-0.44, 0, 0.1], soleR: [0.7, -0.35, 0]
  })
  return [
    [0, guard], [at.wind(0.4), coil], [at.wind(1), hit, "hit"],
    [at.hold(1), pose(hit, { handR: [1.12, 1.35, 0], hips: [0.23, 0.79, 0] }), "snap"],
    [at.rest(0.45), pose(guard, {
      handR: [0.34, 1.3, 0.2], hips: [0.08, 0.86, 0], footR: [-0.2, 0.04, 0.1], hipTurn: [0.06, -0.5, 0]
    })],
    [at.rest(1), guard]
  ]
})

const kick = act("kick", at => {
  const chamber = pose(guard, {
    hips: [0.02, 0.9, 0], hipTurn: [0.1, -0.55, 0], spine: [0.25, -0.1, 0], head: [0.05, -0.3, 0],
    footL: [0.04, 0, -0.04], soleL: [0, -0.4, 0], footR: [0.12, 0.42, 0.08], soleR: [0.7, 0, 0], kneeR: [1, 0.5, 0.1],
    handL: [0.36, 1.42, -0.12], handR: [0.14, 1.2, 0.2]
  })
  const hit = pose(guard, {
    hips: [0.12, 0.93, 0], hipTurn: [-0.42, -0.62, 0.05], spine: [-0.18, -0.25, 0], head: [0.12, -0.3, 0],
    footL: [0.02, 0, -0.04], soleL: [0.35, -0.6, 0], kneeL: [1, 0, -0.1],
    footR: [1.05, 1.42, 0.06], soleR: [-0.5, 0, 0], kneeR: [0.3, 1, 0.2],
    handL: [-0.2, 1.86, -0.42], elbowL: [-0.6, 0.2, -0.6], wristL: [0, 0, 0.3],
    handR: [-0.62, 1.08, 0.36], elbowR: [-0.3, -0.6, 0.6], wristR: [0, 0.4, 0.4]
  })
  return [
    [0, guard], [at.wind(0.5), chamber, "soft"], [at.wind(1), hit, "hit"],
    [at.hold(1), pose(hit, { footR: [1.05, 1.52, 0.06], hips: [0.15, 0.94, 0] }), "snap"],
    [at.rest(0.28), pose(chamber, {
      footR: [0.3, 0.55, 0.08], hips: [0.06, 0.92, 0], hipTurn: [-0.05, -0.6, 0], handL: [0.3, 1.5, -0.25],
      handR: [-0.3, 1.2, 0.35]
    }), "soft"],
    [at.rest(0.68), pose(guard, { footR: [-0.1, 0.02, 0.1], hips: [0.01, 0.87, 0] }), "soft"],
    [at.rest(1), guard]
  ]
})

const low = act("low", at => {
  const drop = pose(guard, {
    hips: [-0.04, 0.6, 0], hipTurn: [0.2, -0.9, 0], spine: [0.3, 0, 0], footL: [0.16, 0.04, -0.02], soleL: [0.4, 0, 0],
    footR: [-0.14, 0, 0.1], soleR: [0.6, -0.7, 0], kneeR: [0.7, 0.3, 0.7], handR: [-0.2, 0.7, 0.35],
    handL: [0.4, 1.0, -0.2]
  })
  const hit = pose(drop, {
    hips: [-0.16, 0.34, 0.02], hipTurn: [-0.25, -1.0, 0], spine: [0.35, 0.05, 0], head: [0.05, -0.35, 0],
    footL: [0.95, 0.07, -0.02], soleL: [-0.25, -0.3, 0], kneeL: [0.1, 1, 0],
    footR: [-0.2, 0, 0.12], soleR: [0.75, -0.6, 0], kneeR: [0.6, 0.4, 0.8],
    handR: [-0.46, 0.04, 0.32], elbowR: [-0.7, 0.3, 0.5], wristR: [0, 1.4, 1.2],
    handL: [0.1, 1.2, -0.42], elbowL: [-0.4, -0.6, -0.6], wristL: [0, 0, 0.3]
  })
  return [
    [0, guard], [at.wind(0.5), drop], [at.wind(1), hit, "hit"],
    [at.hold(1), pose(hit, { footL: [0.98, 0.06, -0.02] }), "snap"],
    [at.rest(0.55), pose(drop, { hips: [-0.02, 0.62, 0] })], [at.rest(1), guard]
  ]
})

const palm = act("palm", at => {
  const coil = pose(guard, {
    hips: [-0.16, 0.76, 0], hipTurn: [0.05, -1.45, 0], spine: [0.1, -0.35, 0], head: [0, -0.35, 0],
    handR: [-0.42, 1.02, 0.18], elbowR: [-1, 0.3, 0.3], wristR: [0, -1.4, 1.1],
    handL: [0.56, 1.34, -0.02], elbowL: [0, -1, -0.4], wristL: [0, 1.3, 0.8],
    footL: [0.24, 0.05, -0.02], soleL: [0.5, -0.1, 0], footR: [-0.26, 0, 0.1]
  })
  const hit = pose(guard, {
    hips: [0.28, 0.73, 0], hipTurn: [0.16, -0.25, 0], spine: [0.12, 0.35, 0], head: [0, -0.25, 0],
    handR: [1.2, 1.2, 0.04], elbowR: [0, -0.9, 0.5], wristR: [0, -1.5, 1.35],
    handL: [-0.5, 1.3, -0.42], elbowL: [-0.2, -1, -0.4], wristL: [0, 1.2, 0.5],
    footL: [0.6, 0, -0.06], soleL: [0, 0, 0], kneeL: [1, 0.2, 0], footR: [-0.52, 0, 0.12], soleR: [0.15, -0.8, 0],
    kneeR: [1, 0.2, 0.3]
  })
  return [
    [0, guard], [at.wind(0.55), coil, "soft", true], [at.wind(1), hit, "hit"],
    [at.hold(1), pose(hit, { hips: [0.32, 0.71, 0], handR: [1.22, 1.22, 0.02] }), "snap"],
    [at.rest(0.25), pose(hit, { hips: [0.27, 0.74, 0], handR: [0.86, 1.2, 0.08] })],
    [at.rest(0.7), pose(guard, { footL: [0.36, 0.02, -0.04], footR: [-0.28, 0, 0.1], hips: [0.04, 0.84, 0] })],
    [at.rest(1), guard]
  ]
})

const overhead = act("overhead", at => {
  const gather = pose(guard, {
    hips: [-0.04, 0.8, 0], hipTurn: [0.2, -0.9, 0], spine: [0.3, -0.1, 0], head: [0.1, -0.35, 0],
    footL: [0.14, 0, -0.04], soleL: [0, -0.5, 0], footR: [-0.4, 0.03, 0.12], soleR: [0.8, -0.4, 0],
    handL: [0.3, 1.0, 0.02], handR: [0.32, 0.92, 0.2], elbowR: [-0.3, -0.6, 0.8]
  })
  const high = pose(guard, {
    hips: [0.02, 0.97, 0], hipTurn: [-0.35, -0.7, 0], spine: [-0.05, -0.2, 0], head: [0.1, -0.35, 0],
    footL: [-0.02, 0, -0.04], soleL: [0.5, -0.6, 0], footR: [0.42, 1.98, 0.08], soleR: [-1.15, 0, 0],
    kneeR: [-0.5, 0.6, 0.3],
    handL: [0.12, 1.12, -0.62], elbowL: [-0.3, -0.7, -0.5], wristL: [0, 1.2, 0.6],
    handR: [-0.56, 1.0, 0.42], elbowR: [-0.4, -0.5, 0.6], wristR: [0, 1.2, 0.6]
  })
  const hit = pose(guard, {
    hips: [0.12, 0.88, 0], hipTurn: [0.1, -0.5, 0], spine: [0.22, -0.1, 0], head: [0.15, -0.3, 0],
    footL: [-0.06, 0, -0.04], soleL: [0.3, -0.6, 0], footR: [1.0, 1.08, 0.06], soleR: [-0.75, 0, 0],
    kneeR: [0.5, 1, 0.2],
    handL: [-0.2, 1.62, -0.5], elbowL: [-0.4, 0, -0.7], wristL: [0, 0, 0.4],
    handR: [-0.52, 1.5, 0.34], elbowR: [-0.5, 0, 0.7], wristR: [0, 0, 0.4]
  })
  const down = pose(guard, {
    hips: [0.24, 0.7, 0], hipTurn: [0.35, -0.3, 0], spine: [0.3, 0, 0], head: [0.05, -0.3, 0],
    footL: [-0.3, 0, -0.06], soleL: [0.8, -0.2, 0], footR: [0.62, 0, 0.1], soleR: [0, 0, 0], kneeR: [1, 0.2, 0.2],
    handL: [-0.26, 1.24, -0.46], elbowL: [-0.6, 0.2, -0.6], handR: [-0.3, 1.1, 0.42], elbowR: [-0.6, 0.2, 0.6]
  })
  return [
    [0, guard], [at.wind(0.3), gather], [at.wind(0.68), high, "over", true],
    [at.wind(0.8), pose(high, { hips: [0.05, 0.98, 0] }), "line"],
    [at.wind(1), hit, "hit", true], [at.hold(1), down, "snap", true],
    [at.rest(0.2), pose(down, { hips: [0.22, 0.66, 0] })],
    [at.rest(0.62), pose(guard, { footR: [0.02, 0.05, 0.12], footL: [0.1, 0, -0.05], hips: [0.02, 0.84, 0] })],
    [at.rest(1), guard]
  ]
})

const launcher = act("launcher", at => {
  const coil = pose(guard, {
    hips: [-0.06, 0.5, 0], hipTurn: [0.35, -1.2, 0], spine: [0.3, -0.3, 0], head: [-0.15, -0.3, 0],
    handR: [-0.32, 0.34, 0.3], elbowR: [-0.8, 0.2, 0.6], wristR: [0, 0, -0.2], handL: [0.42, 1.0, -0.14],
    footL: [0.3, 0, -0.04], soleL: [0, -0.1, 0], footR: [-0.26, 0, 0.12], soleR: [0.6, -0.6, 0]
  })
  const hit = pose(guard, {
    hips: [0.16, 0.84, 0], hipTurn: [-0.05, -0.4, 0], spine: [-0.05, 0.2, 0], head: [-0.25, -0.3, 0],
    handR: [0.74, 1.44, 0.08], elbowR: [0.2, -1, 0.4], wristR: [0, 0.5, 0], handL: [0.0, 0.98, -0.3],
    elbowL: [-0.8, -0.1, -0.5],
    footL: [0.36, 0, -0.04], soleL: [0.3, -0.1, 0], footR: [-0.3, 0, 0.1], soleR: [0.8, -0.3, 0]
  })
  const top = pose(guard, {
    hips: [0.18, 1.0, 0], hipTurn: [-0.12, -0.35, 0], spine: [-0.15, 0.1, 0.05], head: [-0.45, -0.3, 0],
    handR: [0.34, 2.2, 0.06], elbowR: [0.6, -0.2, 0.6], wristR: [0, 0.5, 0], handL: [-0.22, 0.84, -0.36],
    elbowL: [-0.8, 0, -0.5], wristL: [0, 0.8, 0.5],
    footL: [0.2, 0, -0.03], soleL: [0.75, -0.1, 0], footR: [-0.42, 0.34, 0.1], soleR: [1.3, -0.1, 0],
    kneeR: [1, -0.4, 0.2]
  })
  return [
    [0, guard], [at.wind(0.5), coil], [at.wind(1), hit, "hit", true], [at.hold(1), top, "snap", true],
    [at.rest(0.22), pose(top, { hips: [0.17, 0.99, 0] })],
    [at.rest(0.6), pose(guard, {
      hips: [0.04, 0.84, 0], handR: [0.16, 1.64, 0.3], elbowR: [-0.4, -0.4, 0.8], handL: [0.3, 1.1, -0.3],
      footR: [-0.2, 0, 0.1]
    }), "soft", true],
    [at.rest(1), guard]
  ]
})

/** In the air the legs hang free. Heights are still measured from the soles of a standing fighter. */
export const aloft: Pose = pose(guard, {
  hips: [0, 0.98, 0], hipTurn: [0.1, -0.6, 0], spine: [0.1, -0.1, 0], head: [0.05, -0.3, 0],
  footL: [0.12, 0.42, -0.04], soleL: [0.8, -0.1, 0], kneeL: [1, 0.2, 0],
  footR: [-0.32, 0.3, 0.08], soleR: [1.2, -0.2, 0], kneeR: [1, -0.1, 0.1],
  handL: [0.3, 1.5, -0.34], elbowL: [-0.4, -0.7, -0.6], handR: [-0.4, 1.4, 0.36], elbowR: [-0.5, -0.5, 0.6]
})

const airLight = act("airLight", at => {
  const tuck = pose(aloft, {
    footR: [0.06, 0.52, 0.08], kneeR: [1, 0.4, 0.1], hipTurn: [0.2, -0.6, 0], spine: [0.25, 0, 0]
  })
  const hit = pose(aloft, {
    hips: [0.06, 0.98, 0], hipTurn: [-0.2, -0.55, 0], spine: [0.15, -0.1, 0], footR: [0.86, 0.6, 0.06],
    soleR: [-0.05, 0, 0], kneeR: [0.4, 1, 0.1],
    footL: [-0.06, 0.4, -0.05], soleL: [1.0, 0, 0], handL: [-0.12, 1.66, -0.46], elbowL: [-0.6, 0.1, -0.6],
    handR: [-0.52, 1.16, 0.34]
  })
  return [
    [0, aloft], [at.wind(0.5), tuck], [at.wind(1), hit, "hit"],
    [at.hold(1), pose(hit, { footR: [0.88, 0.64, 0.06] }), "snap"],
    [at.rest(1), aloft]
  ]
})

const airHeavy = act("airHeavy", at => {
  const tuck = pose(aloft, {
    hipTurn: [0.25, -1.0, 0], spine: [0.3, -0.2, 0], footL: [0.12, 0.62, -0.02], kneeL: [1, 0.6, 0],
    footR: [-0.05, 0.42, 0.1],
    handL: [0.34, 1.2, -0.1], handR: [0.16, 1.16, 0.2]
  })
  const hit = pose(aloft, {
    hips: [0.02, 1.0, 0], hipTurn: [-0.2, -1.3, -0.55], spine: [0.05, -0.1, -0.1], head: [0.05, -0.35, 0],
    footL: [0.98, 0.62, -0.02], soleL: [-1.15, 0, 0], kneeL: [0.2, 1, 0.3],
    footR: [0.06, 0.52, 0.14], soleR: [0.9, 0, 0], kneeR: [0.8, 0.2, 0.8],
    handL: [0.46, 1.42, -0.3], elbowL: [0, -0.8, -0.6], handR: [-0.66, 1.72, 0.2], elbowR: [-0.4, -0.6, 0.5]
  })
  return [
    [0, aloft], [at.wind(0.5), tuck], [at.wind(1), hit, "hit"],
    [at.hold(1), pose(hit, { footL: [1.0, 0.6, -0.02], hips: [0.05, 0.99, 0] }), "snap"],
    [at.rest(0.4), pose(tuck, { hipTurn: [0.1, -0.8, 0] })], [at.rest(1), aloft]
  ]
})

const wave = act("wave", at => {
  const fold = pose(guard, {
    hips: [-0.12, 0.78, 0], hipTurn: [0.1, -1.5, 0], spine: [0.2, -0.45, 0.05], head: [0.05, -0.35, 0],
    handL: [-0.12, 1.02, 0.34], elbowL: [0.4, -0.4, 0.4], wristL: [0, 0.3, 0], handR: [-0.5, 1.14, 0.2],
    elbowR: [-1, 0.2, 0.2], wristR: [0, 0, -0.3],
    footL: [0.2, 0.02, -0.02], soleL: [0.5, -0.2, 0], footR: [-0.26, 0, 0.12]
  })
  const hit = pose(guard, {
    hips: [0.2, 0.76, 0], hipTurn: [0.15, -0.45, 0], spine: [0.12, 0.1, 0], head: [0, -0.3, 0],
    handL: [0.86, 1.34, -0.14], elbowL: [0.1, -0.8, -0.5], wristL: [0, 0.8, 0.4],
    handR: [0.9, 1.04, 0.16], elbowR: [0.1, -0.8, 0.6], wristR: [0, 0.8, 0.4],
    footL: [0.52, 0, -0.05], soleL: [0, 0, 0], footR: [-0.46, 0, 0.12], soleR: [0.5, -0.6, 0]
  })
  const open = pose(hit, {
    hips: [0.24, 0.74, 0], hipTurn: [0, -0.7, 0], spine: [-0.1, -0.1, 0],
    handL: [0.4, 1.7, -0.52], elbowL: [-0.2, -0.6, -0.8], handR: [0.24, 0.92, 0.66], elbowR: [-0.4, -0.5, 0.8]
  })
  return [
    [0, guard], [at.wind(0.5), fold, "soft", true], [at.wind(0.62), pose(fold, { hips: [-0.13, 0.76, 0] }), "line"],
    [at.wind(1), hit, "hit", true],
    [at.rest(0.16), open, "snap", true], [at.rest(0.45), pose(open, { hips: [0.2, 0.76, 0] })],
    [at.rest(1), guard, "soft", true]
  ]
})

const rush = act("rush", at => {
  const gather = pose(guard, {
    hips: [-0.1, 0.74, 0], hipTurn: [0.3, -0.9, 0], spine: [0.25, -0.1, 0], footL: [0.12, 0, -0.03],
    footR: [-0.3, 0, 0.1], soleR: [0.7, -0.4, 0],
    handL: [0.34, 1.2, -0.1], handR: [-0.4, 0.9, 0.3]
  })
  const skim = pose(guard, {
    hips: [0.0, 0.99, 0], hipTurn: [-0.15, -0.7, 0], spine: [0.1, -0.15, 0], head: [0.08, -0.3, 0],
    footL: [-0.14, 0.09, -0.04], soleL: [0.9, -0.1, 0], kneeL: [1, 0, 0],
    footR: [0.26, 0.62, 0.08], soleR: [0.3, 0, 0], kneeR: [0.9, 0.8, 0.1],
    handL: [-0.1, 1.6, -0.5], elbowL: [-0.6, -0.2, -0.6], handR: [-0.56, 1.24, 0.36], elbowR: [-0.4, -0.4, 0.6]
  })
  const mid = pose(skim, {
    footR: [1.0, 0.98, 0.06], soleR: [-0.2, 0, 0], kneeR: [0.3, 1, 0.1], hipTurn: [-0.3, -0.65, 0]
  })
  const high = pose(skim, {
    footR: [0.98, 1.36, 0.06], soleR: [-0.55, 0, 0], kneeR: [0.2, 1, 0.1], hipTurn: [-0.45, -0.6, 0],
    hips: [0.04, 1.01, 0],
    handL: [-0.3, 1.74, -0.46]
  })
  const last = pose(skim, {
    hips: [0.12, 1.0, 0], hipTurn: [-0.5, -0.95, -0.25], spine: [-0.1, -0.2, 0], footR: [1.12, 1.16, 0.04],
    soleR: [-0.95, 0, 0], kneeR: [0.2, 1, 0.3],
    footL: [-0.42, 0.12, -0.05], soleL: [1.2, -0.1, 0], handL: [0.2, 1.72, -0.5], handR: [-0.72, 1.3, 0.3]
  })
  const folded = (h: number) => pose(skim, { footR: [0.4, h, 0.08], hips: [0.02, 1.0, 0] })
  return [
    [0, guard], [at.wind(0.55), gather], [at.wind(0.8), skim], [at.hit(0), mid, "hit"],
    [at.hit(0.5), folded(0.8), "snap"], [at.hit(1), high, "hit"], [at.hit(1.5), folded(0.9), "snap"],
    [at.hit(2), last, "hit"],
    [at.hold(1), pose(last, { footR: [1.14, 1.18, 0.04] }), "snap"],
    [at.rest(0.4), pose(guard, {
      hips: [0.02, 0.72, 0], hipTurn: [0.25, -0.6, 0], footL: [0.02, 0, -0.04], footR: [0.3, 0.02, 0.1],
      handL: [0.4, 1.2, -0.3], handR: [-0.4, 1.1, 0.4]
    })],
    [at.rest(1), guard]
  ]
})

const rise = act("rise", at => {
  const coil = pose(guard, {
    hips: [-0.08, 0.56, 0], hipTurn: [0.3, -0.8, 0], spine: [0.35, 0, 0], footL: [0.12, 0, -0.04],
    soleL: [0.5, -0.1, 0],
    footR: [-0.2, 0, 0.1], soleR: [0.8, -0.3, 0], handL: [-0.3, 0.6, -0.3], handR: [-0.46, 0.7, 0.34],
    elbowR: [-1, 0.2, 0.2]
  })
  const hit = pose(aloft, {
    hips: [0.02, 0.98, 0], hipTurn: [-0.45, -0.5, 0], spine: [-0.1, -0.1, 0], head: [-0.1, -0.3, 0],
    footR: [0.86, 1.36, 0.06], soleR: [-0.6, 0, 0], kneeR: [0.2, 1, 0.1], footL: [0.02, 0.1, -0.05], soleL: [1.1, 0, 0],
    handL: [-0.5, 1.5, -0.4], elbowL: [-0.6, 0, -0.6], handR: [-0.56, 1.0, 0.36], elbowR: [-0.5, 0, 0.6],
    pivot: [0.05, 1.1, 0], whirl: [0.1, 0, 0]
  })
  const over = (turn: number) => pose(hit, {
    whirl: [turn, 0, 0], footR: [0.96, 1.14, 0.05], footL: [0.18, 0.34, -0.05], kneeL: [1, 0.3, 0],
    handL: [-0.36, 1.66, -0.5], handR: [-0.3, 1.7, 0.5]
  })
  const land = pose(guard, {
    whirl: [2 * Math.PI, 0, 0], pivot: [0.05, 1.1, 0], hips: [-0.02, 0.62, 0], hipTurn: [0.35, -0.7, 0],
    spine: [0.25, 0, 0],
    footL: [0.2, 0, -0.04], soleL: [0.4, -0.1, 0], footR: [-0.22, 0, 0.1], handL: [0.3, 1.05, -0.44],
    handR: [-0.4, 1.0, 0.44], elbowR: [-0.4, -0.2, 0.9]
  })
  // The somersault ends as the feet come down, about seven eighths into the move.
  return [
    [0, guard], [at.wind(0.6), coil], [at.wind(1), hit, "hit", true], [at.hold(0.5), over(1.5), "flow"],
    [at.hold(1), over(3.1), "flow"],
    [at.rest(0.45), pose(aloft, {
      whirl: [5.2, 0, 0], pivot: [0.05, 1.1, 0], footL: [0.16, 0.5, -0.05], footR: [0.02, 0.48, 0.08],
      kneeR: [1, 0.3, 0.1]
    }), "flow"],
    [at.rest(0.7), pose(aloft, {
      whirl: [2 * Math.PI, 0, 0], pivot: [0.05, 1.1, 0], footL: [0.14, 0.1, -0.05], footR: [-0.16, 0.04, 0.08]
    }), "soft"],
    [at.rest(0.86), land, "snap"], [at.rest(1), pose(guard, { whirl: [2 * Math.PI, 0, 0], pivot: [0.05, 1.1, 0] })]
  ]
})

const dive = act("dive", at => {
  const spread = pose(aloft, {
    hips: [0, 1.06, 0], hipTurn: [0.15, -0.7, 0], spine: [0.1, -0.1, 0], head: [0.3, -0.35, 0],
    footL: [0.14, 0.72, -0.04], kneeL: [1, 0.6, 0], footR: [-0.06, 0.66, 0.1], kneeR: [1, 0.4, 0.3], soleR: [0.9, 0, 0],
    handL: [0.1, 1.86, -0.62], elbowL: [-0.3, -0.5, -0.7], wristL: [0, 0.8, 0.5], handR: [-0.3, 1.86, 0.58],
    elbowR: [-0.4, -0.5, 0.7], wristR: [0, 0.8, 0.5]
  })
  const hit = pose(aloft, {
    hips: [-0.1, 0.92, 0], hipTurn: [-0.35, -0.75, 0], spine: [0.1, -0.15, 0], head: [0.3, -0.3, 0],
    footL: [0.58, 0.18, -0.03], soleL: [0.35, 0, 0], kneeL: [0.8, 0.8, 0], footR: [0.02, 0.66, 0.1], soleR: [0.9, 0, 0],
    kneeR: [1, 0.5, 0.2],
    handL: [-0.52, 1.72, -0.4], elbowL: [-0.4, 0.2, -0.6], handR: [-0.72, 1.4, 0.34], elbowR: [-0.4, 0.1, 0.6]
  })
  const land = pose(guard, {
    hips: [0.02, 0.5, 0], hipTurn: [0.4, -0.7, 0], spine: [0.25, 0, 0], footL: [0.3, 0, -0.04], soleL: [0, 0, 0],
    footR: [-0.24, 0, 0.1], soleR: [0.8, -0.3, 0],
    handL: [0.2, 0.96, -0.5], elbowL: [-0.3, 0.2, -0.8], handR: [-0.4, 0.96, 0.46], elbowR: [-0.4, 0.2, 0.8]
  })
  return [
    [0, aloft], [at.wind(0.55), spread], [at.wind(0.75), pose(spread, { hips: [0, 1.08, 0] }), "line"],
    [at.wind(1), hit, "hit"],
    [at.hold(1), pose(hit, { footL: [0.6, 0.16, -0.03] }), "snap"], [at.rest(0.22), land, "snap"], [at.rest(1), guard]
  ]
})

export const sagiMoves = { jab, cross, kick, low, palm, overhead, launcher, airLight, airHeavy, wave, rush, rise, dive }
