import type { MoveId } from "../fight/moves.ts"
import { performed, pose, type Act, type Beat, type Beats } from "./acts.ts"
import type { Pose } from "./skeleton.ts"
import { tetsuGuard as guard } from "./tetsu-stances.ts"
import { tetsuBuild as build } from "./tetsu.ts"

const fists = { openL: false, openR: false }
const act = (id: MoveId, make: (at: Beats) => readonly Beat[]): Act => performed(build, 1, id, make)

const jab = act("jab", at => {
  const coil = pose(guard, {
    hips: [-0.08, 0.76, 0], hipTurn: [0.12, -0.55, 0], handL: [0.3, 1.24, -0.4], elbowL: [-0.8, -0.2, -0.8],
    wristL: [0, 0.6, 0], openL: false, handR: [0.3, 1.0, 0.5]
  })
  const hit = pose(guard, {
    hips: [0.05, 0.74, 0], hipTurn: [0.24, -1.15, 0], spine: [0.25, -0.35, 0], head: [0.02, -0.38, 0],
    handL: [1.2, 1.44, -0.08], elbowL: [0, -0.4, -1], wristL: [0, 1.4, 0], openL: false,
    handR: [-0.1, 0.98, 0.5], elbowR: [-1, 0.2, 0.7], openR: false, footL: [0.5, 0, -0.14], footR: [-0.4, 0, 0.16],
    soleR: [0.3, -0.8, 0]
  })
  return [
    [0, guard], [at.wind(0.5), coil], [at.wind(1), hit, "hit"],
    [at.hold(1), pose(hit, { hips: [0.08, 0.73, 0] }), "snap"],
    [at.rest(0.4), pose(guard, {
      handL: [0.6, 1.3, -0.24], openL: false, hips: [0.06, 0.75, 0], footL: [0.42, 0, -0.15]
    })],
    [at.rest(1), guard]
  ]
})
const cross = act("cross", at => {
  const coil = pose(guard, {
    hips: [-0.14, 0.72, 0], hipTurn: [0.12, -1.2, 0], spine: [0.15, -0.35, 0], handR: [-0.42, 1.2, 0.46],
    elbowR: [-1, 0.2, 0.5], wristR: [0, 0.4, 0], openR: false, openL: false,
    handL: [0.66, 1.3, -0.2]
  })
  const hit = pose(guard, {
    hips: [0.14, 0.7, 0], hipTurn: [0.26, -0.05, 0], spine: [0.24, 0.5, 0], head: [0.05, -0.3, 0],
    handR: [1.35, 1.36, 0.06], elbowR: [0, -0.3, 1], wristR: [0, 1.4, 0], openR: false,
    handL: [0.2, 1.06, -0.46], elbowL: [-0.8, 0.1, -0.8], openL: false, footL: [0.52, 0, -0.18], kneeL: [1, 0.3, -0.2],
    footR: [-0.5, 0, 0.18], soleR: [0.6, -0.5, 0]
  })
  return [
    [0, guard], [at.wind(0.48), coil], [at.wind(1), hit, "hit"],
    [at.hold(1), pose(hit, { hips: [0.18, 0.68, 0], hipTurn: [0.3, 0.02, 0] }), "snap"],
    [at.rest(0.45), pose(guard, {
      hips: [0.1, 0.72, 0], handR: [0.6, 1.16, 0.4], openR: false, footL: [0.44, 0, -0.17], footR: [-0.4, 0.02, 0.17]
    })],
    [at.rest(1), guard]
  ]
})
/** The sole of the foot, like a gate kicked in. */
const kick = act("kick", at => {
  const chamber = pose(guard, {
    hips: [0.02, 0.86, -0.04], hipTurn: [0.15, -0.6, -0.08], spine: [0.3, 0, 0], footL: [0.06, 0, -0.12],
    soleL: [0, -0.5, 0],
    footR: [0.34, 0.66, 0.16], soleR: [-0.5, 0, 0], kneeR: [0.7, 1, 0.5], handL: [0.5, 1.3, -0.5],
    handR: [0.1, 1.2, 0.66]
  })
  const hit = pose(guard, {
    hips: [0.18, 0.9, -0.02], hipTurn: [-0.32, -0.45, 0], spine: [0.02, -0.1, 0], head: [0.12, -0.38, 0],
    footL: [0.0, 0, -0.12], soleL: [0.2, -0.6, 0],
    footR: [1.12, 0.88, 0.06], soleR: [-1.4, 0, 0], kneeR: [0.2, 1, 0.4], handL: [0.3, 1.3, -0.72],
    elbowL: [-0.3, -0.5, -0.9], handR: [-0.5, 1.16, 0.62], elbowR: [-0.7, -0.4, 0.8]
  })
  return [
    [0, guard], [at.wind(0.6), chamber], [at.wind(1), hit, "hit"],
    [at.hold(1), pose(hit, { hips: [0.22, 0.9, -0.02] }), "snap"],
    [at.rest(0.22), pose(chamber, { hips: [0.08, 0.86, -0.02], hipTurn: [0, -0.6, 0] })],
    [at.rest(0.48), pose(guard, {
      hips: [0.12, 0.64, 0], hipTurn: [0.3, -0.5, 0], footL: [-0.06, 0, -0.14], footR: [0.4, 0, 0.2],
      soleR: [0, -0.4, 0]
    }), "hit"],
    [at.rest(0.72), pose(guard, { hips: [0.02, 0.72, 0], footL: [0.12, 0.06, -0.16], footR: [0, 0, 0.18] })],
    [at.rest(1), guard]
  ]
})
/** Down in the wrestler's squat, scraping one heel through the water. */
const low = act("low", at => {
  const sink = pose(guard, {
    hips: [-0.14, 0.52, 0], hipTurn: [0.4, -0.8, 0], spine: [0.25, 0, 0], footL: [0.16, 0.05, -0.12],
    soleL: [0.3, -0.1, 0], footR: [-0.32, 0, 0.18], handL: [0.4, 0.8, -0.5], handR: [0.1, 0.6, 0.6]
  })
  const hit = pose(sink, {
    hips: [-0.16, 0.46, 0], hipTurn: [0.1, -0.9, 0], spine: [0.4, 0, 0], head: [0.05, -0.42, 0],
    footL: [0.96, 0.07, -0.08], soleL: [-0.5, -0.2, 0], kneeL: [0.2, 1, -0.2],
    footR: [-0.3, 0, 0.2], soleR: [0.4, -0.8, 0], kneeR: [0.6, 0.4, 0.9], handL: [0.24, 1.0, -0.66],
    elbowL: [-0.3, 0, -1], handR: [-0.2, 0.5, 0.6], elbowR: [-0.6, 0.2, 0.9]
  })
  return [
    [0, guard], [at.wind(0.5), sink], [at.wind(1), hit, "hit"],
    [at.hold(1), pose(hit, { footL: [1.0, 0.05, -0.08] }), "snap"], [at.rest(0.5), sink], [at.rest(1), guard]
  ]
})
/** The thrust that pushes a man out of the ring, with everything from the back heel behind it. */
const palm = act("palm", at => {
  const coil = pose(guard, {
    hips: [-0.24, 0.64, 0], hipTurn: [0.2, -1.4, 0], spine: [0.25, -0.4, 0], head: [-0.05, -0.42, 0],
    handR: [-0.56, 1.0, 0.4], elbowR: [-1, 0.3, 0.4], wristR: [0, -1.4, 0.9],
    handL: [0.74, 1.24, -0.16], elbowL: [0.1, -0.5, -1], wristL: [0, -1.2, 0.8], footL: [0.3, 0.06, -0.14],
    soleL: [-0.2, -0.2, 0], footR: [-0.42, 0, 0.18]
  })
  const hit = pose(guard, {
    hips: [0.22, 0.64, 0], hipTurn: [0.34, -0.1, 0], spine: [0.24, 0.45, 0], head: [-0.05, -0.32, 0],
    handR: [1.5, 1.28, 0.04], elbowR: [0, -0.3, 1], wristR: [0, -1.5, 1.25],
    handL: [-0.22, 1.1, -0.66], elbowL: [-0.7, 0.2, -0.8], wristL: [0, 0.8, 0.4], footL: [0.66, 0, -0.18],
    kneeL: [1, 0.3, -0.2], footR: [-0.58, 0, 0.18], soleR: [0.4, -0.6, 0], kneeR: [1, 0.2, 0.4]
  })
  return [
    [0, guard], [at.wind(0.5), coil, "soft", true], [at.wind(0.66), pose(coil, { hips: [-0.26, 0.62, 0] }), "line"],
    [at.wind(1), hit, "hit"],
    [at.hold(1), pose(hit, { hips: [0.27, 0.62, 0], hipTurn: [0.38, 0, 0] }), "snap"],
    [at.rest(0.25), pose(hit, { hips: [0.24, 0.63, 0], handR: [1.0, 1.24, 0.12] })],
    [at.rest(0.68), pose(guard, { hips: [0.06, 0.7, 0], footL: [0.46, 0, -0.17], footR: [-0.42, 0.02, 0.17] })],
    [at.rest(1), guard]
  ]
})
/** Both fists come down together like the hammer of a bell. */
const hammer = (x: number, y: number) => ({
  handL: [x, y, -0.06] as const, elbowL: [0.2, -0.3, -1] as const, wristL: [0, 0.3, 0] as const,
  handR: [x - 0.02, y - 0.02, 0.08] as const, elbowR: [0.2, -0.3, 1] as const, wristR: [0, 0.3, 0] as const,
  openL: false, openR: false
})
const overhead = act("overhead", at => {
  const gather = pose(guard, hammer(0.2, 0.7), {
    hips: [-0.12, 0.62, 0], hipTurn: [0.4, -0.75, 0], spine: [0.35, 0, 0], footL: [0.26, 0, -0.16]
  })
  const high = pose(guard, hammer(-0.26, 2.2), {
    hips: [-0.02, 0.94, 0], hipTurn: [-0.2, -0.6, 0], spine: [-0.4, 0, 0], head: [-0.1, -0.42, 0],
    elbowL: [0.7, 0, -0.8], elbowR: [0.7, 0, 0.8],
    footL: [0.22, 0.16, -0.16], soleL: [0.2, -0.2, 0], footR: [-0.3, 0, 0.16], soleR: [0.5, -0.8, 0]
  })
  const hit = pose(guard, hammer(1.0, 1.08), {
    hips: [0.18, 0.68, 0], hipTurn: [0.45, -0.45, 0], spine: [0.45, 0, 0], head: [0, -0.4, 0], footL: [0.54, 0, -0.18],
    footR: [-0.46, 0, 0.18], soleR: [0.5, -0.7, 0]
  })
  const crater = pose(hit, hammer(0.84, 0.24), {
    hips: [0.14, 0.5, 0], hipTurn: [0.7, -0.45, 0], spine: [0.55, 0, 0], head: [-0.1, -0.4, 0]
  })
  return [
    [0, guard], [at.wind(0.26), gather, "soft", true], [at.wind(0.62), high, "soft", true],
    [at.wind(0.78), pose(high, { hips: [0, 0.95, 0], footL: [0.26, 0.2, -0.16] }), "line"],
    [at.wind(1), hit, "hit", true], [at.hold(0.6), crater, "snap", true],
    [at.rest(0.25), pose(crater, { hips: [0.13, 0.51, 0] })],
    [at.rest(0.62), pose(guard, {
      hips: [0.02, 0.66, 0], hipTurn: [0.35, -0.65, 0], handL: [0.66, 0.8, -0.24], handR: [0.4, 0.74, 0.4]
    })],
    [at.rest(1), guard]
  ]
})
/** Digs a claw into the lake and tears it upwards. */
const launcher = act("launcher", at => {
  const dig = pose(guard, {
    hips: [-0.12, 0.5, 0], hipTurn: [0.5, -1.0, 0.1], spine: [0.4, -0.2, 0.1], head: [-0.2, -0.42, 0],
    handR: [-0.3, 0.2, 0.46], elbowR: [-0.8, 0.4, 0.8], wristR: [0, 0, -0.4],
    handL: [0.56, 0.86, -0.34], footL: [0.34, 0, -0.18], footR: [-0.38, 0, 0.18], soleR: [0.4, -0.8, 0]
  })
  const hit = pose(guard, {
    hips: [0.2, 0.76, 0], hipTurn: [0.05, -0.25, 0], spine: [0, 0.3, 0], head: [-0.2, -0.36, 0],
    handR: [0.86, 1.36, 0.1], elbowR: [0.2, -1, 0.6], wristR: [0, 0, -0.7],
    handL: [0.1, 0.84, -0.62], elbowL: [-0.6, 0.2, -0.9], footL: [0.46, 0, -0.18], footR: [-0.36, 0, 0.18],
    soleR: [0.7, -0.5, 0]
  })
  const top = pose(hit, {
    hips: [0.2, 0.92, 0], hipTurn: [-0.2, -0.15, 0], spine: [-0.25, 0.3, 0.08], head: [-0.45, -0.4, 0],
    handR: [0.46, 2.3, 0.1], elbowR: [0.6, -0.3, 0.8], wristR: [0, 0, -0.5],
    handL: [-0.12, 0.8, -0.66], footL: [0.42, 0, -0.18], soleL: [0.3, -0.2, 0], footR: [-0.3, 0, 0.18],
    soleR: [0.9, -0.4, 0]
  })
  return [
    [0, guard], [at.wind(0.52), dig, "soft", true], [at.wind(0.62), pose(dig, { hips: [-0.13, 0.48, 0] }), "line"],
    [at.wind(1), hit, "hit", true], [at.hold(0.8), top, "snap", true],
    [at.rest(0.25), pose(top, { hips: [0.18, 0.91, 0] })],
    [at.rest(0.6), pose(guard, {
      hips: [0.02, 0.72, 0], handR: [0.4, 1.4, 0.56], handL: [0.5, 1.0, -0.4]
    }), "soft", true],
    [at.rest(1), guard]
  ]
})

/** In the air he hangs like a boulder, knees wide. */
export const aloft: Pose = pose(guard, {
  hips: [0, 0.96, 0], hipTurn: [0.2, -0.65, 0], spine: [0.25, -0.05, 0], head: [0.1, -0.42, 0],
  footL: [0.32, 0.42, -0.24], soleL: [0.2, -0.1, 0], kneeL: [0.8, 0.8, -0.7],
  footR: [-0.24, 0.36, 0.26], soleR: [0.5, -0.5, 0], kneeR: [0.7, 0.5, 0.9], handL: [0.56, 1.4, -0.58],
  handR: [0.06, 1.4, 0.7]
})
const airLight = act("airLight", at => {
  const up = pose(aloft, {
    handR: [-0.3, 1.9, 0.5], elbowR: [-0.6, -0.3, 0.8], wristR: [0, 0.4, 0.8], hipTurn: [0.05, -0.9, 0],
    spine: [0.05, -0.25, 0]
  })
  const hit = pose(aloft, {
    hipTurn: [0.45, -0.25, 0], spine: [0.45, 0.3, 0], head: [0.2, -0.38, 0], handR: [0.86, 0.94, 0.12],
    elbowR: [0.1, 0, 1], wristR: [0, 1.4, -0.3], handL: [0.1, 1.5, -0.7], elbowL: [-0.6, 0.1, -0.8]
  })
  return [
    [0, aloft], [at.wind(0.55), up, "soft", true], [at.wind(1), hit, "hit", true],
    [at.hold(1), pose(hit, { handR: [0.66, 0.66, 0.1] }), "snap"], [at.rest(1), aloft]
  ]
})
const airHeavy = act("airHeavy", at => {
  const up = pose(aloft, hammer(-0.2, 2.2), {
    hipTurn: [-0.15, -0.6, 0], spine: [-0.35, 0, 0], footL: [0.2, 0.36, -0.22], footR: [-0.42, 0.3, 0.24],
    elbowL: [0.7, 0, -0.8], elbowR: [0.7, 0, 0.8]
  })
  const hit = pose(aloft, hammer(0.84, 0.76), {
    hipTurn: [0.7, -0.5, 0], spine: [0.6, 0, 0], head: [0.2, -0.4, 0], footL: [0.1, 0.5, -0.24],
    footR: [-0.4, 0.62, 0.24], soleR: [1, -0.3, 0], kneeR: [1, 0.1, 0.6]
  })
  return [
    [0, aloft], [at.wind(0.62), up, "soft", true], [at.wind(1), hit, "hit", true],
    [at.hold(1), pose(hit, hammer(0.6, 0.44)), "snap", true],
    [at.rest(0.4), pose(aloft, { hipTurn: [0.4, -0.6, 0], ...hammer(0.6, 0.8) })],
    [at.rest(1), aloft]
  ]
})
/** One palm slapped on the lake, hard enough to send the bed of it rolling at the enemy. */
const wave = act("wave", at => {
  const high = pose(guard, {
    hips: [-0.06, 0.86, 0], hipTurn: [-0.15, -1.05, -0.1], spine: [-0.2, -0.3, 0], head: [0.05, -0.42, 0],
    handR: [-0.24, 2.1, 0.4], elbowR: [-0.5, -0.3, 0.9], wristR: [0, -1.2, 0.9],
    handL: [0.7, 1.1, -0.4], wristL: [0, -1, 0.7], footL: [0.3, 0.2, -0.16], soleL: [-0.2, -0.2, 0],
    footR: [-0.3, 0, 0.16]
  })
  const slam = pose(guard, {
    hips: [0.16, 0.44, 0], hipTurn: [0.75, -0.35, 0], spine: [0.5, 0.25, 0], head: [-0.2, -0.38, 0],
    handR: [0.84, 0.05, 0.12], elbowR: [-0.1, 0.4, 1], wristR: [0, -1.5, 1.3],
    handL: [-0.3, 1.24, -0.66], elbowL: [-0.6, 0.3, -0.8], footL: [0.52, 0, -0.2], kneeL: [0.8, 0.7, -0.5],
    footR: [-0.44, 0, 0.2], soleR: [0.8, -0.6, 0], kneeR: [0.9, -0.1, 0.6]
  })
  return [
    [0, guard], [at.wind(0.55), high, "soft", true],
    [at.wind(0.68), pose(high, { hips: [-0.05, 0.88, 0], footL: [0.32, 0.24, -0.16] }), "line"],
    [at.wind(1), slam, "hit", true],
    [at.rest(0.36), pose(slam, { hips: [0.15, 0.43, 0] })],
    [at.rest(0.7), pose(guard, { hips: [0.02, 0.64, 0], hipTurn: [0.35, -0.6, 0] }), "soft", true], [at.rest(1), guard]
  ]
})
/** Paws the water once, then runs behind his own horns. */
const rush = act("rush", at => {
  const paw = pose(guard, {
    hips: [-0.2, 0.6, 0], hipTurn: [0.6, -0.8, 0], spine: [0.35, 0, 0], head: [0.3, -0.42, 0], footL: [0.26, 0, -0.18],
    footR: [-0.16, 0.14, 0.16], soleR: [0.4, -0.4, 0], kneeR: [1, 0.4, 0.5],
    handL: [0.1, 0.7, -0.6], elbowL: [-0.8, 0.3, -0.7], handR: [-0.4, 0.66, 0.6], elbowR: [-0.9, 0.3, 0.6]
  })
  const charge = pose(guard, fists, {
    hips: [0, 0.68, 0], hipTurn: [0.85, -0.6, 0], spine: [0.42, 0, 0], head: [0.75, -0.4, 0],
    handL: [-0.2, 0.86, -0.56], elbowL: [-0.6, 0.5, -0.7], handR: [-0.5, 0.8, 0.56], elbowR: [-0.7, 0.5, 0.7],
    footL: [0.36, 0.1, -0.14], soleL: [0, -0.1, 0], footR: [-0.7, 0.04, 0.14], soleR: [1, -0.2, 0],
    kneeR: [1, -0.1, 0.4]
  })
  const other = pose(charge, {
    footL: [-0.6, 0.06, -0.14], soleL: [1, 0, 0], footR: [0.32, 0.12, 0.14], soleR: [0, -0.2, 0], kneeR: [1, 0.3, 0.4],
    hipTurn: [0.85, -0.8, 0]
  })
  const gore = pose(charge, {
    hips: [0.14, 0.72, 0], hipTurn: [0.75, -0.6, 0], spine: [0.3, 0, 0], head: [0.5, -0.4, 0], footL: [0.5, 0, -0.16],
    footR: [-0.74, 0, 0.16]
  })
  return [
    [0, guard], [at.wind(0.34), paw],
    [at.wind(0.52), pose(paw, { footR: [-0.5, 0, 0.16], hips: [-0.22, 0.56, 0], soleR: [0.8, -0.3, 0] }), "snap"],
    [at.wind(0.8), other, "hit"],
    [at.wind(1), gore, "hit"], [at.hold(0.5), pose(other, { hips: [0.1, 0.72, 0] }), "flow"],
    [at.hold(1), gore, "flow"],
    [at.rest(0.3), pose(guard, {
      hips: [0.16, 0.6, 0], hipTurn: [0.4, -0.6, 0], footL: [0.56, 0, -0.2], soleL: [-0.15, -0.2, 0],
      footR: [-0.3, 0, 0.2]
    })],
    [at.rest(1), guard]
  ]
})
/** A fist that takes the whole body off the ground with it. */
const rise = act("rise", at => {
  const sink = pose(guard, {
    hips: [-0.06, 0.46, 0], hipTurn: [0.45, -1.1, 0], spine: [0.4, -0.2, 0], head: [-0.2, -0.42, 0],
    handR: [-0.2, 0.34, 0.44], elbowR: [-0.8, 0.2, 0.8], openR: false, handL: [0.5, 0.9, -0.34], footR: [-0.32, 0, 0.18]
  })
  const hit = pose(guard, {
    hips: [0.14, 0.92, 0], hipTurn: [-0.05, -0.2, 0], spine: [-0.1, 0.35, 0], head: [-0.3, -0.36, 0],
    handR: [0.66, 1.62, 0.08], elbowR: [0.4, -1, 0.5], wristR: [0, 0, -0.2], openR: false,
    handL: [0, 0.9, -0.6], elbowL: [-0.7, 0.2, -0.8], openL: false, footL: [0.3, 0.02, -0.16], soleL: [0.6, -0.1, 0],
    footR: [-0.1, 0.3, 0.18], soleR: [0.8, -0.2, 0], kneeR: [1, 0.5, 0.4]
  })
  const top = pose(hit, {
    hips: [0.06, 0.98, 0], hipTurn: [-0.2, -0.1, 0], spine: [-0.25, 0.4, 0.1], head: [-0.5, -0.4, 0],
    handR: [0.3, 2.4, 0.08], elbowR: [0.6, -0.2, 0.8],
    footL: [0.02, 0.06, -0.16], soleL: [1, 0, 0], footR: [0.24, 0.56, 0.2], kneeR: [0.9, 0.8, 0.4]
  })
  return [
    [0, guard], [at.wind(0.55), sink, "soft", true], [at.wind(1), hit, "hit", true], [at.hold(0.4), top, "snap", true],
    [at.hold(1), pose(top, { hips: [0.05, 0.99, 0] })],
    [at.rest(0.4), pose(aloft, { footL: [0.36, 0.2, -0.22], footR: [-0.28, 0.2, 0.24] })],
    [at.rest(0.72), pose(guard, {
      hips: [0, 0.48, 0], hipTurn: [0.4, -0.7, 0], spine: [0.35, 0, 0], handL: [0.56, 0.66, -0.6],
      handR: [0.1, 0.66, 0.7]
    }), "hit"],
    [at.rest(1), guard]
  ]
})
/** Curls up at the top of the jump and drops on both fists. */
const dive = act("dive", at => {
  const curl = pose(aloft, hammer(-0.1, 2.14), {
    hips: [0, 1.1, 0], hipTurn: [0.1, -0.7, 0], spine: [0, 0, 0], head: [0.3, -0.42, 0], footL: [0.26, 0.74, -0.24],
    footR: [0, 0.74, 0.26], soleR: [0.3, -0.4, 0], elbowL: [0.6, 0, -0.8], elbowR: [0.6, 0, 0.8]
  })
  const drop = pose(aloft, hammer(0.44, 0.26), {
    hips: [-0.12, 0.92, 0], hipTurn: [0.8, -0.55, 0], spine: [0.55, 0, 0], head: [-0.1, -0.4, 0],
    footL: [-0.2, 0.62, -0.26], soleL: [1, 0, 0], kneeL: [1, 0.2, -0.6], footR: [-0.5, 0.74, 0.28],
    soleR: [1.3, -0.2, 0], kneeR: [1, 0, 0.7]
  })
  const crater = pose(guard, hammer(0.6, 0.08), {
    hips: [-0.06, 0.44, 0], hipTurn: [0.75, -0.55, 0], spine: [0.5, 0, 0], head: [0.1, -0.4, 0],
    footL: [0.26, 0, -0.26], kneeL: [0.7, 0.7, -0.8], footR: [-0.4, 0, 0.24], soleR: [0.7, -0.6, 0],
    kneeR: [0.8, 0.1, 0.9]
  })
  return [
    [0, aloft], [at.wind(0.5), curl, "soft", true], [at.wind(0.78), pose(curl, { hips: [0, 1.12, 0] }), "line"],
    [at.wind(1), drop, "hit", true], [at.hold(1), drop],
    [at.rest(0.12), crater, "snap"], [at.rest(0.45), pose(crater, { hips: [-0.06, 0.45, 0] })], [at.rest(1), guard]
  ]
})

export const tetsuMoves = {
  jab, cross, kick, low, palm, overhead, launcher, airLight, airHeavy, wave, rush, rise, dive
}
