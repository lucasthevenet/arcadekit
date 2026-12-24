import { add, clamp, compose, cross, dot, euler, identity, length, limb, normalize, place, scale, sub, turn, type Frame, type V3 } from "./math.ts"
import { partIndex, parts } from "./parts.ts"

/** Bone lengths in metres. Each fighter has a set. */
export interface Build {
  /** Half the distance between the hip joints. */
  readonly hip: number
  readonly thigh: number
  readonly shin: number
  /** Height of the ankle joint above the sole. */
  readonly ankle: number
  readonly pelvisToBelly: number
  readonly bellyToChest: number
  readonly chestToNeck: number
  readonly neckToHead: number
  /** From the chest joint to the left shoulder joint. x is out, y is up, z is forward. */
  readonly shoulder: V3
  readonly upperArm: number
  readonly forearm: number
}

export interface Turn {
  /** Radians. Positive pitch bends forward. Positive yaw turns away from the camera, negative yaw shows it the chest. */
  readonly pitch: number
  readonly yaw: number
  readonly roll: number
}
export interface Reach {
  /** Where the wrist or the ankle goes. */
  readonly at: V3
  /** Which way the elbow or the knee points. */
  readonly pole: V3
  /** Turns the hand or foot away from its natural line. */
  readonly bend: Turn
}

/**
 * A pose in fighter space: +x is towards the opponent, +y is up from the ground, +z is towards the camera.
 * Turning around mirrors x, so every pose is authored once, facing right.
 */
export interface Pose {
  readonly pelvis: { readonly at: V3; readonly turn: Turn }
  /** Relative to the pelvis, shared between the belly and the chest. */
  readonly spine: Turn
  /** Relative to fighter space, so the eyes stay on the opponent while the body turns. */
  readonly head: Turn
  readonly handL: Reach
  readonly handR: Reach
  readonly footL: Reach
  readonly footR: Reach
  readonly palmL: boolean
  readonly palmR: boolean
}

/** Fighter space seen from the body: forward is +z, the left side is +x. */
const facingForward: Frame = { x: [0, 0, -1], y: [0, 1, 0], z: [1, 0, 0], at: [0, 0, 0] }
const turned = (t: Turn, at: V3 = [0, 0, 0]) => euler(t.pitch, t.yaw, t.roll, at)
const part = (t: Turn, share: number): Turn => ({ pitch: t.pitch * share, yaw: t.yaw * share, roll: t.roll * share })

/** The joint between two bones that reach from `from` towards `to`, bent towards `pole`. */
export function bend(from: V3, to: V3, a: number, b: number, pole: V3): { readonly joint: V3; readonly end: V3 } {
  const line = sub(to, from)
  const far = clamp(length(line), Math.abs(a - b) + 1e-3, a + b - 1e-3)
  const along = normalize(line)
  let side = sub(pole, scale(along, dot(pole, along)))
  if (length(side) < 1e-4) side = cross(along, [0.2, 0.1, 1])
  side = normalize(side)
  const reach = (a * a - b * b + far * far) / (2 * far)
  const lift = Math.sqrt(Math.max(0, a * a - reach * reach))
  return { joint: add(add(from, scale(along, reach)), scale(side, lift)), end: add(from, scale(along, far)) }
}

const mirrored = (f: Frame): Frame => ({ ...f, x: scale(f.x, -1) })

/** Solve a pose into one frame per piece, still in fighter space. */
export function solve(build: Build, pose: Pose): Frame[] {
  const frames: Frame[] = parts.map(() => identity)
  const put = (name: string, frame: Frame) => {
    const i = partIndex[name]!
    frames[i] = parts[i]!.side === -1 ? mirrored(frame) : frame
  }
  const pelvis = compose({ ...facingForward, at: pose.pelvis.at }, turned(pose.pelvis.turn))
  const belly = compose(pelvis, turned(part(pose.spine, 0.45), [0, build.pelvisToBelly, 0]))
  const chest = compose(belly, turned(part(pose.spine, 0.55), [0, build.bellyToChest, 0]))
  const neckAt = place(chest, [0, build.chestToNeck, 0])
  const look = compose({ ...facingForward, at: neckAt }, turned(pose.head))
  const neckUp = normalize(add(chest.y, look.y))
  const neck: Frame = limb(add(neckAt, scale(neckUp, 1)), neckAt, look.z)
  put("pelvis", pelvis)
  put("belly", belly)
  put("chest", chest)
  put("neck", { ...neck, at: neckAt })
  const head = { ...look, at: add(neckAt, scale(neckUp, build.neckToHead)) }
  put("head", head)
  put("crest", head)
  for (const side of [1, -1] as const) {
    const s = side === 1 ? "L" : "R"
    const hand = side === 1 ? pose.handL : pose.handR
    const shoulder = place(chest, [build.shoulder[0] * side, build.shoulder[1], build.shoulder[2]])
    const arm = bend(shoulder, hand.at, build.upperArm, build.forearm, hand.pole)
    const upper = limb(shoulder, arm.joint, chest.z)
    // The crook of the elbow faces the way the forearm folds.
    const fold = sub(arm.end, shoulder)
    const lower = limb(arm.joint, arm.end, length(cross(normalize(fold), lowerAxis(arm.joint, arm.end))) > 0.05 ? fold : chest.z)
    put("upperArm" + s, upper)
    put("forearm" + s, lower)
    put("fist" + s, compose({ ...lower, at: arm.end }, turned(mirrorTurn(hand.bend, side))))
    // The shoulder guard follows half of the arm's swing.
    const cap = limb(shoulder, add(shoulder, add(scale(normalize(sub(arm.joint, shoulder)), 0.55), scale(chest.y, -0.45))), chest.z)
    put("shoulder" + s, cap)

    const foot = side === 1 ? pose.footL : pose.footR
    const hip = place(pelvis, [build.hip * side, -0.02, 0])
    const leg = bend(hip, foot.at, build.thigh, build.shin, foot.pole)
    put("thigh" + s, limb(hip, leg.joint, foot.pole))
    put("shin" + s, limb(leg.joint, leg.end, foot.pole))
    const sole = compose({ ...facingForward, at: leg.end }, turned(mirrorTurn(foot.bend, 1)))
    put("foot" + s, sole)
  }
  // Skirt plates hang from the belt. `cloth.ts` swings them.
  put("skirtF", compose(pelvis, euler(-0.12, 0, 0, [0, -0.03, 0.115])))
  put("skirtB", compose(pelvis, euler(-0.12, Math.PI, 0, [0, -0.03, -0.115])))
  put("skirtSideL", compose(pelvis, euler(0, 0, 0.14, [0.145, -0.03, 0])))
  put("skirtSideR", compose(pelvis, euler(0, 0, -0.14, [-0.145, -0.03, 0])))
  return frames
}
const lowerAxis = (a: V3, b: V3) => normalize(sub(b, a))
const mirrorTurn = (t: Turn, side: 1 | -1): Turn => ({ pitch: t.pitch, yaw: t.yaw * side, roll: t.roll * side })

/** Move solved frames into the world. Facing left mirrors the fighter, like a sprite sheet would. */
export function stand(frames: readonly Frame[], x: number, y: number, z: number, facing: 1 | -1): Frame[] {
  const flip = (v: V3): V3 => [v[0] * facing, v[1], v[2]]
  return frames.map(f => ({
    x: flip(f.x),
    y: flip(f.y),
    z: flip(f.z),
    at: [x + f.at[0] * facing, y + f.at[1], z + f.at[2]]
  }))
}
void turn
